/* ------------------------------------------------------------------
 * AudioEngine
 *  - gets audio from: display/tab/system capture, mic/line-in, local files, or a built-in demo synth
 *  - turns it into: a log-spaced spectrum, a stable oscilloscope waveform, 4 AGC-normalised bands,
 *    beat + onset pulses, tempo, and "the drop"
 *  - captured audio is NEVER routed to the speakers (the source app already plays it)
 *
 * Analysis runs in fixed 1/60 s steps whatever the display's refresh rate is. Beats are found from how much the
 * low end jumps between two looks at it, so looking more often (144/240 Hz screens) would hide them.
 * ------------------------------------------------------------------ */
(function () {
  const TEX_W = 512;      // width of the audio texture (row0 = spectrum, row1 = waveform)
  const STEP = 1 / 60;    // analysis step
  const ONSET_N = 512;    // ~8.5 s of onset history for the tempo estimate
  // Spectrum level below which we call it silence. Captured audio is digitally silent when paused, so even music turned
  // way down counts; a microphone always hisses a little.
  const SILENCE = 0.003, SILENCE_MIC = 0.012;

  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.analyser = null;
      this.sourceNode = null;
      this.rawStream = null;
      this.mode = 'idle'; // idle | capture | mic | demo | file
      this.label = '';
      this.onEnded = null;
      this.onTrack = null;       // file mode: (name) => {}

      // user settings
      this.sensitivity = 1;
      this.volume = 0.5; this.muted = false;   // demo synth + files only

      // output for the renderer
      this.tex = new Uint8Array(TEX_W * 2);
      this.bass = 0; this.lowmid = 0; this.mid = 0; this.high = 0; this.energy = 0;
      this.beat = 0; this.flux = 0; this.beatCount = 0;
      this.drop = 0; this.dropCount = 0;       // the kick coming back after a breakdown
      this.songCount = 0;                      // sound starting again after a silence
      this.bpm = 0; this.tempoConf = 0; this.beatPhase = 0; this.pulse = 0; this.gridBeats = 0;
      this.presence = 0;                       // 0 = silence, 1 = music (smoothed)
      this.heard = false;                      // has the current source made any sound yet?
      this.silentTime = 0; this.level = 0;

      this._files = []; this._fileIdx = 0; this._el = null; this._elNode = null; this._url = null;
      this._spec = new Float32Array(TEX_W);
      this._freq = null; this._wave = null;
      this._map = null;
      this._clock = 0; this._acc = 0;
      this._demo = null;
      this._resetAnalysis();
    }

    /** forget everything learned about the previous source (levels, tempo, beat history) */
    _resetAnalysis() {
      this._bandMax = [0.25, 0.25, 0.25, 0.25];
      this._specMax = 0.3;
      this._lowAvg = 0; this._fluxAvg = 0.01; this._lastBeat = -9;
      this._prevLow = new Float32Array(Math.floor(TEX_W * 0.26));
      this._prevSpec = new Float32Array(TEX_W >> 2);
      this._onset = new Float32Array(ONSET_N); this._onsetPos = 0; this._sinceTempo = 0;
      this._strengths = []; this._lastHit = -9; this._lastForce = 0; this._lastKick = -9; this._kickRun = 0;
      this.bpm = 0; this.tempoConf = 0;
      this.silentTime = 0; this.heard = false;
    }

    _ensureCtx() {
      if (!this.ctx) {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 2048;
        this.analyser.smoothingTimeConstant = 0.45;
        this.analyser.minDecibels = -92;
        this.analyser.maxDecibels = -12;
        // keep the analyser "pulled" without making any sound
        this.silent = this.ctx.createGain();
        this.silent.gain.value = 0;
        this.analyser.connect(this.silent).connect(this.ctx.destination);
        // the only path to the speakers: demo synth and local files
        this.monitor = this.ctx.createGain();
        this.monitor.connect(this.ctx.destination);
        this._applyVolume();
        this._freq = new Uint8Array(this.analyser.frequencyBinCount);
        this._wave = new Uint8Array(this.analyser.fftSize);
        this._buildMap();
      }
      this.resume();
    }

    /** browsers may start or put the context to sleep until a click; safe to call any time */
    resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); }

    // map TEX_W log-spaced output bins -> FFT bins: [first, last] where a bin covers several, or [centre] where
    // it is narrower than one FFT bin (the low end), which gets interpolated instead of stair-stepping
    _buildMap() {
      const sr = this.ctx.sampleRate, n = this.analyser.frequencyBinCount;
      const binHz = sr / this.analyser.fftSize;
      const fmin = 28, fmax = Math.min(16000, sr / 2 - 100);
      const ratio = fmax / fmin;
      this._map = [];
      for (let j = 0; j < TEX_W; j++) {
        const lo = fmin * Math.pow(ratio, j / TEX_W) / binHz, hi = fmin * Math.pow(ratio, (j + 1) / TEX_W) / binHz;
        if (hi - lo < 1) this._map.push([Math.min(n - 1.001, (lo + hi) / 2)]);
        else this._map.push([Math.floor(lo), Math.min(n - 1, Math.ceil(hi))]);
      }
    }

    _disconnect() {
      if (this.sourceNode) { try { this.sourceNode.disconnect(); } catch (e) {} this.sourceNode = null; }
      if (this._demo) { this._demo.stop(); this._demo = null; }
      if (this._el) { this._el.pause(); this._el.removeAttribute('src'); }
      if (this._url) { URL.revokeObjectURL(this._url); this._url = null; }
      if (this.rawStream) { this.rawStream.getTracks().forEach(t => { t.onended = null; t.stop(); }); this.rawStream = null; }
    }

    _attachStream(stream, mode, label) {
      this._disconnect();
      this._ensureCtx();
      this._resetAnalysis();
      this.rawStream = stream;
      const audioOnly = new MediaStream(stream.getAudioTracks());
      this.sourceNode = this.ctx.createMediaStreamSource(audioOnly);
      this.sourceNode.connect(this.analyser);
      this.mode = mode; this.label = label;
      stream.getAudioTracks().forEach(t => {
        t.onended = () => {
          if (this.rawStream !== stream) return;
          const was = this.mode;
          this.stop();
          if (this.onEnded) this.onEnded(was);
        };
      });
    }

    /** Tab / window / whole-system capture (Chrome: tick "Share tab audio" / "Share system audio").
     *  dropVideo: we never look at the picture; Electron can stop that track outright. */
    async useCapture({ dropVideo } = {}) {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 1 }, width: { ideal: 320 }, height: { ideal: 180 } },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 },
        systemAudio: 'include',
        windowAudio: 'system',
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'include',
        monitorTypeSurfaces: 'include',
      });
      if (!stream.getAudioTracks().length) {
        stream.getTracks().forEach(t => t.stop());
        const err = new Error('NO_AUDIO_TRACK');
        err.code = 'NO_AUDIO_TRACK';
        throw err;
      }
      // the raw track label is something like "web-contents-media-stream://42:1", so describe the kind instead
      const v = stream.getVideoTracks()[0];
      const surface = v && v.getSettings ? v.getSettings().displaySurface : '';
      const label = { browser: 'a browser tab', window: 'a window', monitor: 'everything this computer plays' }[surface] || 'shared audio';
      if (v) { if (dropVideo) v.stop(); else v.enabled = false; }
      this._attachStream(stream, 'capture', label);
    }

    async useMic(deviceId) {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2,
        },
      });
      this._attachStream(stream, 'mic', stream.getAudioTracks()[0].label || 'input device');
    }

    startDemo() {
      this._disconnect();
      this._ensureCtx();
      this._resetAnalysis();
      this._demo = new DemoSynth(this.ctx, this.analyser, this.monitor);
      this._demo.start();
      this.mode = 'demo'; this.label = 'the built-in demo synth';
    }

    /** play audio files from disk, one after the other, round and round */
    async playFiles(files) {
      if (!files.length) return;
      this._disconnect();
      this._ensureCtx();
      if (!this._el) {
        this._el = new Audio();
        this._elNode = this.ctx.createMediaElementSource(this._el);
        this._el.addEventListener('ended', () => { if (this.mode === 'file') this._playFile(this._fileIdx + 1); });
      }
      this._elNode.connect(this.analyser); this._elNode.connect(this.monitor);
      this.sourceNode = this._elNode;
      this.mode = 'file'; this._files = files;
      await this._playFile(0);
    }
    async _playFile(i, tries = 0) {
      const n = this._files.length;
      this._fileIdx = ((i % n) + n) % n;
      const f = this._files[this._fileIdx];
      if (this._url) URL.revokeObjectURL(this._url);
      this._url = URL.createObjectURL(f);
      this._resetAnalysis();
      this.label = f.name.replace(/\.[^.]+$/, '');
      this._el.src = this._url;
      try { await this._el.play(); }
      catch (e) {
        if (e.name === 'AbortError') return;                        // superseded by a newer track or source
        if (tries + 1 < n) return this._playFile(i + 1, tries + 1);  // unplayable file in a pile of good ones: skip it
        this.stop();
        throw new Error(`"${f.name}" isn't a sound file this browser can play`);
      }
      if (this.onTrack) this.onTrack(this.label);
    }
    skipFile(d) { if (this.mode === 'file') this._playFile(this._fileIdx + d).catch(() => {}); }
    get paused() { return this.mode === 'file' && this._el.paused; }
    togglePause() { if (this.mode === 'file') { if (this._el.paused) this._el.play().catch(() => {}); else this._el.pause(); } }

    setVolume(v, muted) { this.volume = v; this.muted = !!muted; this._applyVolume(); }
    _applyVolume() { if (this.monitor) this.monitor.gain.value = this.muted ? 0 : this.volume * this.volume * 2; }  // squared: feels even to the ear

    /** a live copy of whatever is being visualised, for recording clips */
    tapStream() {
      if (!this.ctx) return null;
      const d = this.ctx.createMediaStreamDestination();
      this.analyser.connect(d);
      return { stream: d.stream, release: () => { try { this.analyser.disconnect(d); } catch (e) {} } };
    }

    stop() { this._disconnect(); this.mode = 'idle'; this.label = ''; }

    /** call once per frame */
    update(dt) {
      // pulses fade every frame so they stay smooth on fast displays
      this.beat *= Math.exp(-dt * 5.5);
      this.flux *= Math.exp(-dt * 7);
      this.drop *= Math.exp(-dt * 1.6);
      if (this.bpm) {
        const before = this.beatPhase;
        this.beatPhase = (this.beatPhase + dt * this.bpm / 60) % 1;
        if (this.beatPhase < before) this.gridBeats++;
      }
      this.pulse = this.bpm ? Math.exp(-this.beatPhase * 3.2) * Math.min(1, this.tempoConf * 1.6) * this.presence : 0;

      this._acc += dt;
      const n = Math.floor(this._acc / STEP + 1e-6);
      if (n < 1) return;
      this._acc -= n * STEP;
      this._analyse(n * STEP, n);
    }

    _analyse(dt, steps) {
      this._clock += dt;
      const spec = this._spec;
      const live = this.mode !== 'idle' && !!this.analyser;

      if (live) {
        this.analyser.getByteFrequencyData(this._freq);
        this.analyser.getByteTimeDomainData(this._wave);
      }

      // ---- spectrum -> log bins, tilt, AGC, attack/decay smoothing
      let frameMax = 0, sum = 0;
      const decay = Math.exp(-dt * 9), attack = 1 - Math.exp(-dt * 60);
      for (let j = 0; j < TEX_W; j++) {
        let v = 0;
        if (live) {
          const m = this._map[j];
          if (m.length === 1) {
            const i = m[0] | 0, f = m[0] - i;
            v = (this._freq[i] * (1 - f) + this._freq[i + 1] * f) / 255;
          } else {
            let mx = 0;
            for (let i = m[0]; i <= m[1]; i++) if (this._freq[i] > mx) mx = this._freq[i];
            v = mx / 255;
          }
        }
        // gentle high-frequency tilt: music is bass-heavy, we want the whole range alive
        v *= 0.85 + 1.5 * (j / TEX_W);
        sum += v;
        if (v > frameMax) frameMax = v;
        const s = spec[j];
        spec[j] = v > s ? s + (v - s) * attack : s * decay + v * (1 - decay);
      }
      this.level = sum / TEX_W;
      this._specMax = Math.max(this._specMax * Math.exp(-dt * 0.25), frameMax, 0.35);
      const agc = Math.min(3.5, Math.max(1, 0.9 / this._specMax)) * this.sensitivity;
      for (let j = 0; j < TEX_W; j++) this.tex[j] = Math.min(255, spec[j] * agc * 255) | 0;

      // ---- is anything playing?
      const loud = live && this.level > (this.mode === 'mic' ? SILENCE_MIC : SILENCE);
      if (loud) {
        if (this.silentTime > 0.9) this.songCount++;
        this.heard = true; this.silentTime = 0;
      } else this.silentTime += dt;
      this.presence += ((loud ? 1 : 0) - this.presence) * (1 - Math.exp(-dt * (loud ? 5 : 1.2)));

      // ---- bands
      const avg = (u0, u1) => {
        const a = Math.floor(u0 * TEX_W), b = Math.floor(u1 * TEX_W);
        let s = 0; for (let j = a; j < b; j++) s += this.tex[j];
        return s / ((b - a) * 255);
      };
      const raw = [avg(0, 0.2), avg(0.2, 0.45), avg(0.45, 0.7), avg(0.7, 1)];
      const norm = raw.map((r, i) => {
        r /= this.sensitivity;   // the AGC must not cancel out the user's sensitivity setting
        this._bandMax[i] = Math.max(this._bandMax[i] * Math.exp(-dt * 0.15), r, 0.22);
        return Math.min(1, r / this._bandMax[i] * this.sensitivity);
      });
      const sm = (cur, tgt) => cur + (tgt - cur) * (1 - Math.exp(-dt * (tgt > cur ? 40 : 7.5)));
      this.bass = sm(this.bass, norm[0]);
      this.lowmid = sm(this.lowmid, norm[1]);
      this.mid = sm(this.mid, norm[2]);
      this.high = sm(this.high, norm[3]);
      this.energy = sm(this.energy, (norm[0] * 0.5 + norm[1] * 0.25 + norm[2] * 0.15 + norm[3] * 0.1));

      // ---- beat (bass transient vs. running average) and broadband onset (spectral flux)
      // Beats = sudden rises in the low end (flux), not "bass is loud": sustained sub-bass must not mask the kick.
      let lowFlux = 0;
      const low = this._prevLow, lowN = low.length;
      for (let j = 0; j < lowN; j++) {
        const v = Math.min(1, spec[j] * agc), d = v - low[j];
        if (d > 0) lowFlux += d * v * v * 1.6;   // a kick lands loud; on a dB scale a faint pluck out of silence rises just as far
        low[j] = v;
      }
      lowFlux /= lowN;
      this._lowAvg += (lowFlux - this._lowAvg) * (1 - Math.exp(-dt * 2.0));
      if (live && lowFlux > (this._lowAvg * 2.2 + 0.012) / Math.sqrt(this.sensitivity)) {
        // Normally at most one beat per 0.19 s, but a clearly harder hit gets through: basslines love to play a note right
        // before the kick, and that note must not make us deaf to the kick itself.
        const since = this._clock - this._lastBeat;
        if (since > 0.19 || (since > 0.06 && lowFlux > this._lastForce * 1.5)) this._onBeat(lowFlux);
      }

      let flux = 0;
      for (let j = 0; j < TEX_W; j += 4) { const d = this.tex[j] - this._prevSpec[j >> 2]; if (d > 0) flux += d; this._prevSpec[j >> 2] = this.tex[j]; }
      flux /= (TEX_W / 4) * 255;
      this._fluxAvg += (flux - this._fluxAvg) * (1 - Math.exp(-dt * 1.2));
      if (live && flux > this._fluxAvg * 1.8 + 0.01) this.flux = Math.min(1, this.flux + 0.6);

      // ---- tempo
      for (let i = 0; i < steps; i++) { this._onset[this._onsetPos] = i ? 0 : lowFlux + flux * 0.35; this._onsetPos = (this._onsetPos + 1) % ONSET_N; }
      this._sinceTempo += dt;
      if (this._sinceTempo > 0.5) { this._sinceTempo = 0; this._estimateTempo(); }

      // ---- waveform: trigger on a rising zero-crossing so the scope is stable; normalise amplitude
      const row = TEX_W;
      if (live) {
        const w = this._wave, N = w.length, win = 1024;
        let start = 0;
        for (let i = 1; i < N - win; i++) { if (w[i - 1] < 128 && w[i] >= 128) { start = i; break; } }
        let pk = 0;
        for (let i = 0; i < win; i++) pk = Math.max(pk, Math.abs(w[start + i] - 128));
        const gain = Math.min(1 / Math.max(pk / 128, 0.12), 6);
        for (let j = 0; j < TEX_W; j++) {
          const x = (w[start + ((j * win) / TEX_W | 0)] - 128) / 128 * gain * 0.8;
          this.tex[row + j] = Math.max(0, Math.min(255, 128 + x * 127)) | 0;
        }
      } else {
        this.tex.fill(128, row);
      }
    }

    _onBeat(strength) {
      const now = this._clock;
      // A proper kick is at least about half as strong as this track's typical one. Typical = a percentile, not an average: the
      // first sound out of silence hits several times harder than any kick, and would otherwise disqualify all of them.
      const recent = this._strengths;
      if (now - this._lastHit < 0.07) recent[recent.length - 1] = Math.max(recent[recent.length - 1], strength);   // same hit, still rising
      else { recent.push(strength); if (recent.length > 24) recent.shift(); }
      this._lastHit = now;
      const typical = recent.slice().sort((a, b) => a - b)[Math.floor((recent.length - 1) * 0.75)];
      const force = Math.min(1, strength / typical);
      if (force < 0.55) { this.beat = Math.max(this.beat, force * 0.7); return; }   // a bass note: a nudge, not a beat

      this.beat = 1; this._lastBeat = now; this._lastForce = strength; this.beatCount++;
      // pull the steady beat grid towards the beat we just heard
      const err = this.beatPhase > 0.5 ? this.beatPhase - 1 : this.beatPhase;
      if (Math.abs(err) < 0.3 || this.tempoConf < 0.3) this.beatPhase = (this.beatPhase - err * 0.3 + 1) % 1;

      // THE DROP: the kick is back after several seconds without one, in a track that had been kicking along before
      const gap = now - this._lastKick;
      if (gap > 3 && gap < 60 && this._kickRun >= 8 && this.presence > 0.6) { this.drop = 1; this.dropCount++; }
      if (gap > 3) this._kickRun = 0;
      this._kickRun++; this._lastKick = now;
    }

    /** Which regular spacing do the last ~8 s of onsets line up with best? (autocorrelation comb) */
    _estimateTempo() {
      if (this.presence < 0.5) { this.tempoConf *= 0.8; if (this.tempoConf < 0.05) this.bpm = 0; return; }
      const N = ONSET_N, x = new Float32Array(N);
      let mean = 0; for (let i = 0; i < N; i++) mean += this._onset[i]; mean /= N;
      for (let i = 0; i < N; i++) x[i] = this._onset[(this._onsetPos + i) % N] - mean;
      // a little blur so spacings that fall between two steps still match
      for (let i = N - 1; i > 0; i--) x[i] = x[i] * 0.6 + x[i - 1] * 0.4;
      const maxLag = 220, ac = new Float32Array(maxLag + 2);
      for (let l = 0; l <= maxLag + 1; l++) { let s = 0; for (let i = l; i < N; i++) s += x[i] * x[i - l]; ac[l] = s / (N - l); }
      if (ac[0] <= 1e-9) return;
      const at = (l) => { const i = l | 0; return i > maxLag ? 0 : (ac[i] + (ac[i + 1] - ac[i]) * (l - i)) / ac[0]; };
      let best = 0, bestScore = -1e9;
      for (let bpm = 70; bpm <= 180; bpm += 0.5) {
        const lag = 3600 / bpm;
        let s = 0, wsum = 0;
        for (let m = 1; m <= 4; m++) if (lag * m < maxLag) { s += at(lag * m); wsum++; }
        s = s / wsum - 0.45 * Math.max(0, at(lag / 2));                  // strong halfway point = we're at half the real tempo
        s *= Math.exp(-Math.pow(Math.log2(bpm / 122), 2) * 0.35);         // mild preference for common tempos
        if (this.bpm && Math.abs(bpm - this.bpm) < 2) s *= 1.1;           // don't flip-flop
        if (s > bestScore) { bestScore = s; best = bpm; }
      }
      const conf = Math.max(0, Math.min(1, at(3600 / best) * 1.4));
      this.tempoConf += (conf - this.tempoConf) * 0.4;
      if (!this.bpm || Math.abs(best - this.bpm) > 4) this.bpm = best; else this.bpm += (best - this.bpm) * 0.35;
    }
  }

  /* ------------------------------------------------------------------
   * Tiny sequenced demo synth so the thing works with no music source.
   * 16-bar loop: 8 bars of groove, a 4-bar breakdown with a snare build, then the drop.
   * ------------------------------------------------------------------ */
  class DemoSynth {
    constructor(ctx, analyser, monitor) {
      this.ctx = ctx;
      this.out = ctx.createGain();
      this.out.gain.value = 0.35;
      this.out.connect(analyser);           // visualiser always hears it, even muted
      this.out.connect(monitor);            // speakers, at the user's volume
      this.bpm = 118; this.step = 0; this.next = ctx.currentTime + 0.1; this.timer = null;
      const len = ctx.sampleRate;
      this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      // pad: slow detuned saws through a wobbling lowpass
      this.pad = [];
      const padGain = ctx.createGain(); padGain.gain.value = 0.05;
      this.padFilter = ctx.createBiquadFilter(); this.padFilter.type = 'lowpass'; this.padFilter.frequency.value = 900; this.padFilter.Q.value = 6;
      this.padFilter.connect(padGain).connect(this.out);
      this.lfo = ctx.createOscillator(); this.lfo.frequency.value = 0.13;
      const lg = ctx.createGain(); lg.gain.value = 700; this.lfo.connect(lg).connect(this.padFilter.frequency); this.lfo.start();
      for (let i = 0; i < 4; i++) {
        const o = ctx.createOscillator(); o.type = 'sawtooth'; o.detune.value = (i - 1.5) * 9;
        o.frequency.value = 110; o.connect(this.padFilter); o.start(); this.pad.push(o);
      }
    }
    start() { this.timer = setInterval(() => this.schedule(), 25); }
    stop() {
      clearInterval(this.timer);
      try { this.lfo.stop(); this.pad.forEach(o => o.stop()); this.out.disconnect(); } catch (e) {}
    }
    schedule() {
      const spb = 60 / this.bpm / 4; // 16th
      while (this.next < this.ctx.currentTime + 0.12) { this.play(this.step, this.next); this.next += spb; this.step = (this.step + 1) % 256; }
    }
    play(s, t) {
      const bar = (s / 16) | 0, st = s % 16, chord = bar % 4;
      const calm = bar >= 8 && bar < 12, build = bar === 11, big = bar >= 12;
      if (!calm && st % 4 === 0) this.kick(t);
      if (!calm && (st === 4 || st === 12)) this.snare(t);
      if (build && (st % 4 === 0 || st >= 8)) this.snare(t, 0.12 + 0.4 * st / 16);
      if (!calm && st % 2 === 0) this.hat(t, st % 4 === 2 ? 0.5 : 0.25);
      if (!calm && st % 4 === 3 && (big || bar % 2 === 1)) this.hat(t, 0.15, true);
      const root = [55, 55, 65.41, 49][chord];       // A1 A1 C2 G1
      const arp = [1, 1.5, 2, 3, 2, 1.5, 2, 4, 1, 1.5, 2, 3, 4, 3, 2, 1.5];
      if (!calm && (st % 2 === 0 || st % 4 === 3)) this.bass(t, root * (st % 4 === 0 ? 1 : 2), 0.16);
      if (!calm || st % 2 === 0) this.lead(t, root * (calm && st % 4 ? 8 : 4) * arp[st], calm ? 0.09 : 0.12);
      if (st === 0) {
        const ch = [[1, 1.2, 1.5], [1.2, 1.5, 1.8], [1, 1.25, 1.5], [0.89, 1.12, 1.33]][chord];
        this.pad.forEach((o, i) => o.frequency.setTargetAtTime(root * 4 * ch[i % 3] * (i > 2 ? 2 : 1), t, 0.4));
      }
    }
    env(g, t, a, d, peak) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
    kick(t) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.frequency.setValueAtTime(170, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
      this.env(g, t, 0.004, 0.35, 1.0); o.connect(g).connect(this.out); o.start(t); o.stop(t + 0.4);
    }
    snare(t, v = 0.55) {
      const n = this.ctx.createBufferSource(); n.buffer = this.noiseBuf;
      const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 0.8;
      const g = this.ctx.createGain(); this.env(g, t, 0.003, 0.18, v);
      n.connect(f).connect(g).connect(this.out); n.start(t); n.stop(t + 0.25);
    }
    hat(t, v, open) {
      const n = this.ctx.createBufferSource(); n.buffer = this.noiseBuf;
      const f = this.ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7500;
      const g = this.ctx.createGain(); this.env(g, t, 0.002, open ? 0.12 : 0.04, v * 0.5);
      n.connect(f).connect(g).connect(this.out); n.start(t); n.stop(t + 0.2);
    }
    bass(t, hz, v) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain(), f = this.ctx.createBiquadFilter();
      o.type = 'sawtooth'; o.frequency.value = hz; f.type = 'lowpass'; f.Q.value = 8;
      f.frequency.setValueAtTime(1400, t); f.frequency.exponentialRampToValueAtTime(140, t + 0.18);
      this.env(g, t, 0.005, 0.2, v); o.connect(f).connect(g).connect(this.out); o.start(t); o.stop(t + 0.3);
    }
    lead(t, hz, v) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = 'square'; o.frequency.value = hz;
      this.env(g, t, 0.004, 0.11, v * 0.5); o.connect(g).connect(this.out); o.start(t); o.stop(t + 0.16);
    }
  }

  window.AudioEngine = AudioEngine;
  window.AUDIO_TEX_W = TEX_W;
})();
