/* WebGL2 video-feedback renderer. Owns the GPU side only: give it a "look" (scene params + shapes + clocks) and an
 * audio frame, and it draws. Also renders the little scene previews for the gallery. */
(function () {
  const TAU = Math.PI * 2;
  // The shader clocks wrap here. Every multiplier in the shaders is a multiple of 1/100, so this lands exactly on a
  // whole number of cycles: no jump, and no float-precision mush after a few hours of partying.
  const CLOCK_WRAP = TAU * 100, FLOW_WRAP = 500;

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas; this.ok = false; this.lost = false; this.error = '';
      this.W = 2; this.H = 2; this.frozen = false;
      canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
      canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.init(); });
      this.init();
    }

    init() {
      const gl = this.gl = this.canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
      if (!gl) { this.error = 'This browser can\'t do WebGL2, which Far Out needs. Try the latest Chrome or Edge, and check that hardware acceleration is on in its settings.'; return; }
      this.useFloat = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
      this.parallel = gl.getExtension('KHR_parallel_shader_compile');
      try {
        this.progs = {};
        for (const k of ['warp', 'post', 'e:' + Scenes.list[0].layers[0].emit]) this._start(k);
        this._finish('warp'); this._finish('post');
        this._queue = SHADERS.names.map((n) => 'e:' + n);   // the other shapes compile in the background, one per frame
      } catch (e) { this.error = 'Shader error:\n' + e.message; return; }

      const tex = (w, h, ifmt, fmt, wrap) => {
        const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
      };
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      this.audioTex = tex(AUDIO_TEX_W, 2, gl.R8, gl.RED, gl.CLAMP_TO_EDGE);
      this.palTex = tex(256, 1, gl.RGBA8, gl.RGBA, gl.REPEAT);
      this._pal = this._pal || { now: Scenes.paletteRamp('rainbow'), to: Scenes.paletteRamp('rainbow'), mix: 0, mixTo: 0 };
      this._palDirty = true; this._palBytes = new Uint8Array(256 * 4);

      gl.bindVertexArray(gl.createVertexArray());
      this.main = { fb: null, cur: 0, old: null }; this.thumb = null;
      this._size = null; this.ok = true;
    }

    _start(name) {
      if (this.progs[name]) return;
      const gl = this.gl, p = gl.createProgram(), fsSrc = name === 'warp' ? SHADERS.WARP : name === 'post' ? SHADERS.POST : SHADERS.emitter(name.slice(2));
      const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); return s; };
      const vs = sh(gl.VERTEX_SHADER, SHADERS.VERT), fs = sh(gl.FRAGMENT_SHADER, fsSrc);
      gl.linkProgram(p);
      this.progs[name] = { name, p, vs, fs, u: null };
    }
    /** compiled yet? never blocks (if the browser can tell us; otherwise says yes and _finish will wait) */
    _ready(key) {
      this._start(key);
      const o = this.progs[key];
      return !!o.u || !this.parallel || this.gl.getProgramParameter(o.p, this.parallel.COMPLETION_STATUS_KHR);
    }
    _finish(key) {
      this._start(key);
      const gl = this.gl, o = this.progs[key];
      if (o.u) return o;
      if (!gl.getProgramParameter(o.p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(o.name + ': ' + (gl.getShaderInfoLog(o.fs) || gl.getShaderInfoLog(o.vs) || gl.getProgramInfoLog(o.p)));
      o.u = {};
      const n = gl.getProgramParameter(o.p, gl.ACTIVE_UNIFORMS) || 0;
      for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(o.p, i); o.u[info.name] = gl.getUniformLocation(o.p, info.name); }
      return o;
    }
    _use(key, values) {
      const gl = this.gl, o = this._finish(key);
      gl.useProgram(o.p);
      for (const k in values) {
        const loc = o.u[k]; if (loc === undefined) continue;   // each program only has the uniforms it uses
        const v = values[k];
        if (typeof v === 'number') gl.uniform1f(loc, v);
        else if (v.int !== undefined) gl.uniform1i(loc, v.int);
        else if (v.length === 2) gl.uniform2f(loc, v[0], v[1]);
        else if (v.length === 3) gl.uniform3f(loc, v[0], v[1], v[2]);
        else gl.uniform4f(loc, v[0], v[1], v[2], v[3]);
      }
    }

    _target(w, h, float, mips = true) {
      const gl = this.gl, tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1, float ? gl.RGBA16F : gl.RGBA8, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.clearColor(0, 0, 0, 1); if (ok) gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { tex, fbo, ok, w, h };
    }
    _free(t) { if (t) { this.gl.deleteTexture(t.tex); this.gl.deleteFramebuffer(t.fbo); } }
    _pair(w, h) {
      let pair = [this._target(w, h, this.useFloat), this._target(w, h, this.useFloat)];
      if (this.useFloat && !(pair[0].ok && pair[1].ok)) {   // float render targets unsupported -> 8-bit fallback
        pair.forEach((t) => this._free(t)); this.useFloat = false;
        pair = [this._target(w, h, false), this._target(w, h, false)];
      }
      return pair;
    }

    /** match the canvas to the window: scale 1 = every physical pixel, longest side at most maxSide */
    resize(scale, maxSide) {
      if (this.frozen && this.main.fb) return;      // recording: a size change mid-clip breaks video encoders
      const dpr = window.devicePixelRatio || 1;
      let w = this.canvas.clientWidth * dpr, h = this.canvas.clientHeight * dpr;
      const k = Math.min(1, maxSide / Math.max(w, h, 1)) * scale;
      w = Math.max(64, Math.round(w * k)); h = Math.max(64, Math.round(h * k));
      if (w === this.W && h === this.H && this.main.fb) return;
      this.W = this.canvas.width = w; this.H = this.canvas.height = h;
      const m = this.main;
      if (m.fb) { this._free(m.old); m.old = m.fb[m.cur]; this._free(m.fb[1 - m.cur]); }   // keep the last picture so a resize doesn't flash black
      m.fb = this._pair(w, h); m.cur = 0;
    }

    setPalette(id) {
      const p = this._pal;
      if (id === 'rainbow') { p.mixTo = 0; return; }
      p.to = Scenes.paletteRamp(id); p.mixTo = 1;
      if (p.mix < 0.02) p.now.set(p.to);
      this._palDirty = true;
    }
    _stepPalette(dt) {
      const p = this._pal, k = 1 - Math.exp(-dt * 2.2);
      p.mix += (p.mixTo - p.mix) * k;
      if (Math.abs(p.mixTo - p.mix) < 0.002) p.mix = p.mixTo;
      let moved = 0;
      for (let i = 0; i < p.now.length; i++) { const d = p.to[i] - p.now[i]; moved = Math.max(moved, Math.abs(d)); p.now[i] += d * k; }
      if (moved > 0.4 || this._palDirty) {
        this._palDirty = false;
        for (let i = 0; i < p.now.length; i++) this._palBytes[i] = p.now[i];
        const gl = this.gl;
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.palTex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, this._palBytes);
      }
    }

    /** One step of the feedback loop into `store`. look = { params, layers, clock, ... }, a = audio frame. */
    _feedback(store, look, a, dt) {
      const gl = this.gl, p = look.params, c = look.clock;
      const speed = look.speed, k = Math.min(dt * 60, 3), m = k * speed;       // k: ageing per frame, m: motion per frame
      const beat = a.beat * look.punch, flux = a.flux * look.punch;
      const write = store.fb[1 - store.cur], read = store.old || store.fb[store.cur], W = write.w, H = write.h;

      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.audioTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, AUDIO_TEX_W, 2, gl.RED, gl.UNSIGNED_BYTE, a.tex);

      const zoom = 1 + (p.zoom - 1) * m * (1 + a.bass) - beat * 0.011 * m;
      c.flow = (c.flow - Math.log(zoom) + FLOW_WRAP) % FLOW_WRAP;     // total outward drift so far (tunnel and stars scroll with it)
      const decay = Math.min(0.985, 1 - (1 - (p.decay - 0.012)) * Math.pow(2, 1 - 2 * look.trails));
      const fade = Math.pow(decay, k);

      gl.bindFramebuffer(gl.FRAMEBUFFER, write.fbo);
      gl.viewport(0, 0, W, H);
      gl.disable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, read.tex);
      this._use('warp', {
        uPrev: { int: 0 }, uRes: [W, H], uTime: c.time, uPhase: c.phase, uHue: c.hue, uK: k,
        uZoom: zoom,
        uRot: (p.rot * m * (1 + a.high * 1.5) + beat * 0.010 * m) * c.dir,
        uSwirl: p.swirl * m * (1 + a.mid) * c.dir,
        uWarp: p.warp * m * (1 + a.mid * 2),
        uRipple: p.ripple * m * (1 + a.bass), uVortex: p.vortex * m * (1 + a.mid) * c.dir,
        uDrift: [p.driftX * m, p.driftY * m],
        uShock: [c.shockR, c.shock * m * 0.035],
        uDecay: fade,
        uHueShift: (p.hue + a.high * 0.010) * k * look.colorSpeed,
        uBlur: 1 - Math.pow(1 - p.blur * 0.5, k),
        uKaleido: look.layers.length ? look.layers[look.layers.length - 1].kaleido : 0,
        uBrush: look.brush || [0, 0, 0, 0], uPaint: look.paint ? Math.min(1, k) : 0, uWell: look.well ? [look.well[0], look.well[1], look.well[2] * 0.055 * k] : [0, 0, 0],
      });
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const shared = {
        uAudio: { int: 1 }, uRes: [W, H], uPhase: c.phase, uFlow: c.flow, uHue: c.hue,
        uBass: a.bass, uMid: a.mid, uHigh: a.high, uBeat: beat, uEnergy: a.energy, uFlux: flux, uPulse: a.pulse * look.punch, uDrop: a.drop * look.punch,
        uGain: (0.55 + 0.55 * a.energy) * look.level, uFade: decay, uK: k,
      };
      for (const l of look.layers) {
        if (l.w < 0.004 || (!look.wait && !this._ready('e:' + l.emit))) continue;   // still compiling: join in a moment later, don't stall the show
        shared.uWeight = l.w; shared.uKaleido = l.kaleido;
        this._use('e:' + l.emit, shared);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.disable(gl.BLEND);

      store.cur = 1 - store.cur;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, write.tex);
      gl.generateMipmap(gl.TEXTURE_2D);
      if (store.old) { this._free(store.old); store.old = null; }
    }

    _post(store, look, a, target) {
      const gl = this.gl, c = look.clock, W = target ? target.w : this.W, H = target ? target.h : this.H;
      const beat = a.beat * look.punch;
      gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
      gl.viewport(0, 0, W, H);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.palTex);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, store.fb[store.cur].tex);
      this._use('post', {
        uTex: { int: 0 }, uPalette: { int: 2 }, uRes: [W, H], uTime: c.time, uBeat: beat, uEnergy: a.energy, uDrop: a.drop * look.punch,
        uAberr: look.params.aberr * look.intensity, uBloom: look.params.bloom, uWobble: look.intensity,
        uMirror: look.mirror, uMirrorTurn: Math.sin(c.phase * 0.05) * Math.PI, uPalMix: target ? 0 : this._pal.mix, uExposure: look.exposure,
      });
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    draw(look, a, dt) {
      if (!this.ok || this.lost || !this.main.fb) return;
      if (this._queue.length) this._start(this._queue.shift());
      this._stepPalette(dt);
      this._feedback(this.main, look, a, dt);
      this._post(this.main, look, a, null);
    }

    /** advance a look's clocks. Shared by the live picture and the previews. */
    static tick(c, dt, a, speed) {
      c.time = (c.time + dt) % CLOCK_WRAP;
      c.phase = (c.phase + dt * speed * (0.30 + a.energy * 1.5 + a.bass * 0.6)) % CLOCK_WRAP;
      c.hue = (c.hue + dt * (0.012 + 0.05 * a.energy)) % 1;
      const dirTo = Math.floor(a.beatCount / 16) % 2 ? -1 : 1;           // the spin reverses every 16 beats
      c.dir += (dirTo - c.dir) * Math.min(1, dt * 1.2);
      if (c.shock > 0) { c.shockR += dt * 1.5; c.shock = c.shockR > 2.6 ? 0 : c.shock * Math.exp(-dt * 0.9); }
    }
    static newClock(seed = Math.random()) { return { time: 0, phase: seed * 200, hue: seed, flow: seed * 50, dir: 1, shock: 0, shockR: 0 }; }

    /** Render one scene for a couple of simulated seconds at postage-stamp size and return it as ImageData. */
    preview(scene, a, makeAudio, w = 208, h = 117) {
      if (!this.ok || this.lost) return null;
      const gl = this.gl;
      if (!this.thumb) { this.thumb = { fb: this._pair(w, h), cur: 0, old: null, out: this._target(w, h, false, false), px: new Uint8Array(w * h * 4) }; }
      const t = this.thumb;
      for (const f of t.fb) { gl.bindFramebuffer(gl.FRAMEBUFFER, f.fbo); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
      const look = { params: scene, layers: scene.layers, clock: Renderer.newClock(0.13), speed: 1, punch: 1, intensity: 1, trails: 0.5, colorSpeed: 1, level: 1, mirror: 0, exposure: 1.15, wait: true };
      const dt = 1 / 60;
      for (let i = 0; i < 90; i++) { makeAudio(a, 3 + i * dt); Renderer.tick(look.clock, dt, a, 1); this._feedback(t, look, a, dt); }
      this._post(t, look, a, t.out);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, t.px);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const img = new ImageData(w, h);
      for (let y = 0; y < h; y++) img.data.set(t.px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
      return img;
    }
  }
  window.Renderer = Renderer;
})();
