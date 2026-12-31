/* Runs src/audio.js outside the browser, against a fake AnalyserNode that behaves like Chrome's
 * (Blackman window, per-call smoothing, dB -> byte mapping), so analysis can be tested at any frame rate. */
const fs = require('fs'), path = require('path'), vm = require('vm');

const tables = new Map();
function table(n) {
  let t = tables.get(n); if (t) return t;
  const rev = new Uint32Array(n), cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), win = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; rev[i] = j; }
  for (let k = 0; k < n / 2; k++) { cos[k] = Math.cos(2 * Math.PI * k / n); sin[k] = -Math.sin(2 * Math.PI * k / n); }
  for (let i = 0; i < n; i++) win[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / n) + 0.08 * Math.cos(4 * Math.PI * i / n);
  tables.set(n, t = { rev, cos, sin, win, im: new Float64Array(n), out: new Float64Array(n / 2) });
  return t;
}
/* windowed magnitude spectrum; destroys `re` */
function fftMag(re) {
  const n = re.length, { rev, cos, sin, win, im, out } = table(n);
  im.fill(0);
  for (let i = 0; i < n; i++) re[i] *= win[i];
  for (let i = 1; i < n; i++) { const j = rev[i]; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, step = n / len;
    for (let k = 0; k < half; k++) {
      const wr = cos[k * step], wi = sin[k * step];
      for (let i = k; i < n; i += len) {
        const j = i + half, xr = re[j] * wr - im[j] * wi, xi = re[j] * wi + im[j] * wr;
        re[j] = re[i] - xr; im[j] = im[i] - xi; re[i] += xr; im[i] += xi;
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]) / n;
  return out;
}

class FakeAnalyser {
  constructor(signal, sr) { this.signal = signal; this.context = { sampleRate: sr }; this.pos = 0; this.fftSize = 2048; this.smoothingTimeConstant = 0.45; this.minDecibels = -92; this.maxDecibels = -12; this._last = null; this._prevPos = -1; }
  get frequencyBinCount() { return this.fftSize / 2; }
  _window() { const N = this.fftSize, e = Math.floor(this.pos), w = new Float64Array(N); for (let i = 0; i < N; i++) { const k = e - N + i; w[i] = k >= 0 && k < this.signal.length ? this.signal[k] : 0; } return w; }
  getByteFrequencyData(out) {
    const N = this.fftSize, w = this._window();
    const m = fftMag(w), t = this.smoothingTimeConstant;
    if (!this._last) this._last = new Float64Array(N / 2);
    for (let i = 0; i < m.length; i++) {
      this._last[i] = t * this._last[i] + (1 - t) * m[i];
      const db = 20 * Math.log10(Math.max(this._last[i], 1e-12));
      out[i] = Math.max(0, Math.min(255, 255 * (db - this.minDecibels) / (this.maxDecibels - this.minDecibels)));
    }
  }
  getByteTimeDomainData(out) { const w = this._window(); for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(255, 128 * (1 + w[i]))); }
}

function loadEngine(file) {
  const window = {}; const ctx = vm.createContext({ window, console, navigator: {}, Math, setInterval, clearInterval });
  vm.runInContext(fs.readFileSync(file || path.join(__dirname, '..', 'src', 'audio.js'), 'utf8'), ctx);
  return window.AudioEngine;
}

/* Kick + bass + hats + pad. `mute(t)` can silence the drums for a stretch (breakdowns). */
function makeTrack({ bpm = 120, seconds = 20, sr = 48000, gain = 0.5, kick = () => true, silent = () => false }) {
  const n = Math.floor(seconds * sr), s = new Float32Array(n), spb = 60 / bpm; let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  let ph = 0, lastBeat = -1;
  for (let i = 0; i < n; i++) {
    const t = i / sr, b = Math.floor(t / spb), bt = t - b * spb; if (silent(t)) continue;
    if (b !== lastBeat) { ph = 0; lastBeat = b; }
    let v = 0.10 * Math.sin(2 * Math.PI * 220 * t) + 0.07 * Math.sin(2 * Math.PI * 331 * t) + 0.12 * Math.sin(2 * Math.PI * 55 * t);
    if (kick(t)) { ph += 2 * Math.PI * (45 + 120 * Math.exp(-bt * 28)) / sr; v += 0.8 * Math.exp(-bt * 11) * Math.sin(ph); }
    const h = (t % (spb / 2)); v += 0.10 * rnd() * Math.exp(-h * 60);
    s[i] = v * gain;
  }
  return s;
}

/* A trickier track, modelled on the demo synth: the bassline plays right before every kick (the 16th just ahead of the
 * beat), and there's a pad, an arpeggio and a snare build in the breakdown. bars: string, one letter per bar,
 * g = groove, c = calm (no kick, no bass), b = build (calm + snares). */
function makeSong({ bpm = 118, bars = 'gggg', sr = 48000 }) {
  const six = 60 / bpm / 4, n = Math.floor((bars.length * 16 * six + 0.3) * sr), s = new Float32Array(n), kicks = [];
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const add = (t, len, f) => { const i0 = Math.floor((t + 0.1) * sr); for (let i = 0; i < len * sr && i0 + i < n; i++) s[i0 + i] += f(i / sr) * 0.35; };
  const env = (t, a, d) => (t < a ? Math.pow(1e-4, 1 - t / a) : Math.pow(1e-4, Math.min(1, (t - a) / d)));
  for (let k = 0; k < bars.length * 16; k++) {
    const bar = k >> 4, st = k % 16, t = k * six, groove = bars[bar] === 'g', root = [55, 55, 65.41, 49][bar % 4];
    if (groove && st % 4 === 0) { kicks.push(t + 0.1); let ph = 0; add(t, 0.35, (x) => { ph += 2 * Math.PI * Math.max(42, 170 * Math.pow(42 / 170, x / 0.12)) / sr; return Math.sin(ph) * env(x, 0.004, 0.35); }); }
    if ((groove && (st === 4 || st === 12)) || (bars[bar] === 'b' && (st % 4 === 0 || st >= 8))) add(t, 0.18, (x) => rnd() * 0.25 * env(x, 0.003, 0.18));
    if (groove && (st % 2 === 0 || st % 4 === 3)) { const hz = root * (st % 4 === 0 ? 1 : 2); add(t, 0.22, (x) => { let v = 0; const cut = 1400 * Math.pow(0.1, Math.min(1, x / 0.18)); for (let h = 1; h * hz < 1400; h++) v += Math.sin(2 * Math.PI * hz * h * x) / h / (1 + Math.pow(h * hz / cut, 4)); return v * 0.6 * 0.16 * env(x, 0.005, 0.2); }); }
    add(t, 0.12, (x) => Math.sign(Math.sin(2 * Math.PI * root * 4 * [1, 1.5, 2, 3][st % 4] * x)) * 0.06 * env(x, 0.004, 0.11));
    if (st === 0) for (const r of [1, 1.2, 1.5]) add(t, 16 * six, (x) => Math.sin(2 * Math.PI * root * 4 * r * x) * 0.02);
  }
  return { signal: s, kicks };
}

/* Attach a signal to an engine and play it at `fps`; onFrame(engine, t) after each update. */
function run(Engine, signal, fps, onFrame, sr = 48000) {
  const e = new Engine(), an = new FakeAnalyser(signal, sr);
  e.ctx = { sampleRate: sr, state: 'running' }; e.analyser = an; e.mode = 'capture';
  e._freq = new Uint8Array(an.frequencyBinCount); e._wave = new Uint8Array(an.fftSize); e._buildMap();
  const dt = 1 / fps, end = signal.length / sr;
  for (let t = dt; t < end; t += dt) { an.pos = t * sr; e.update(dt); if (onFrame) onFrame(e, t); }
  return e;
}
/** play a song and compare the beats heard with the kicks written */
function listen(Engine, song, fps = 60) {
  let n = 0, drops = 0; const beats = [], dropAt = [];
  run(Engine, song.signal, fps, (e, t) => { if (e.beatCount > n) { n = e.beatCount; beats.push(t); } if (e.dropCount > drops) { drops = e.dropCount; dropAt.push(t); } });
  const near = (t, list) => list.some((x) => Math.abs(x - t) < 0.07), from = song.kicks[0] + 2;   // the first two seconds are for settling in
  return { hit: song.kicks.filter((k) => k > from && near(k, beats)).length / song.kicks.filter((k) => k > from).length, extra: beats.filter((b) => b > from && !near(b, song.kicks)).length, beats, dropAt };
}
module.exports = { loadEngine, makeTrack, makeSong, run, listen };
