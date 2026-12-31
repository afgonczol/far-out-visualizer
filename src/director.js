/* The Director decides what's on screen: crossfades between scenes, remembers where we've been,
 * and runs the auto-journey (new scene on a timer, on the drop, or when a new song starts). */
(function () {
  const PACE = { slow: [50, 80], normal: [18, 34], fast: [7, 13] };
  const ease = (x) => x * x * (3 - 2 * x);

  class Director {
    /** settings: the live settings object ({auto, pace, onlyFavs, surprises, favs, skips, trips}) */
    constructor(settings, rnd = Math.random) {
      this.set = settings; this.rnd = rnd;
      this.scene = Scenes.list[0];
      this.params = {}; this._from = {};
      for (const k of Scenes.NUM_KEYS) this.params[k] = this._from[k] = this.scene[k];
      this.layers = this.scene.layers.map((l) => ({ emit: l.emit, kaleido: l.kaleido, w: l.w, from: l.w, to: l.w }));
      this.t = 1; this.fade = 2.8;
      this.history = [this.scene]; this.pos = 0;
      this.since = 0; this._nextIn(); this._waiting = 0;
      this._drops = 0; this._songs = 0; this._bars = 0;
      this.onChange = null;
    }
    all() { return Scenes.list.concat(this.set.trips); }
    find(id) { return this.all().find((s) => s.id === id); }
    _nextIn() { const [a, b] = PACE[this.set.pace] || PACE.normal; this.nextIn = a + this.rnd() * (b - a); }

    /** crossfade to a scene. Shapes already on screen fade from wherever they are, so mashing Space never pops. */
    go(scene, { fade = 2.8, remember = true } = {}) {
      if (!scene) return;
      if (remember && scene !== this.scene) {
        this.history.length = this.pos + 1;
        this.history.push(scene);
        if (this.history.length > 60) this.history.shift();
        this.pos = this.history.length - 1;
      }
      this.scene = scene; this.t = 0; this.fade = fade; this.since = 0; this._waiting = 0; this._nextIn();
      for (const k of Scenes.NUM_KEYS) this._from[k] = this.params[k];
      const want = scene.layers.map((l) => ({ ...l }));
      for (const l of this.layers) {
        l.from = l.w;
        const same = want.findIndex((x) => x.emit === l.emit && x.kaleido === l.kaleido);
        l.to = same >= 0 ? want.splice(same, 1)[0].w : 0;
      }
      for (const x of want) this.layers.push({ emit: x.emit, kaleido: x.kaleido, w: 0, from: 0, to: x.w });
      while (this.layers.length > 5) {   // each layer costs a full-screen pass: drop the faintest one that's leaving
        const leaving = this.layers.filter((l) => l.to === 0).sort((a, b) => a.w - b.w)[0];
        if (!leaving) break;
        this.layers.splice(this.layers.indexOf(leaving), 1);
      }
      if (this.onChange) this.onChange(scene);
    }
    back() { if (this.pos > 0) { this.pos--; this.go(this.history[this.pos], { remember: false, fade: 1.4 }); } }
    next(opts) {
      if (this.pos < this.history.length - 1) { this.pos++; this.go(this.history[this.pos], { remember: false, fade: 1.4 }); }
      else this.go(this.choose(), opts);
    }
    surprise() { this.go(Scenes.surprise(this.rnd), { fade: 1.6 }); }

    /** a random scene the user hasn't hidden, not one of the last few, favourites more often */
    choose() {
      const s = this.set;
      if (s.surprises && !s.onlyFavs && this.rnd() < 0.18) return Scenes.surprise(this.rnd);
      let pool = this.all().filter((x) => !s.skips.includes(x.id));
      if (s.onlyFavs) { const f = pool.filter((x) => s.favs.includes(x.id)); if (f.length) pool = f; }
      if (!pool.length) pool = Scenes.list;
      const recent = this.history.slice(-Math.min(8, Math.floor(pool.length / 2))).concat(pool.length > 1 ? this.scene : []);
      const fresh = pool.filter((x) => !recent.includes(x));
      if (fresh.length) pool = fresh;
      const weight = (x) => (s.favs.includes(x.id) ? 3 : 1);
      let r = this.rnd() * pool.reduce((n, x) => n + weight(x), 0);
      return pool.find((x) => (r -= weight(x)) < 0) || pool[pool.length - 1];
    }

    update(dt, a) {
      this.since += dt;
      if (this.t < 1) {
        this.t = Math.min(1, this.t + dt / this.fade);
        const e = ease(this.t);
        for (const k of Scenes.NUM_KEYS) this.params[k] = this._from[k] + (this.scene[k] - this._from[k]) * e;
        for (const l of this.layers) l.w = l.from + (l.to - l.from) * e;
        if (this.t >= 1) this.layers = this.layers.filter((l) => l.to > 0);
      }
      const drop = a.dropCount !== this._drops, song = a.songCount !== this._songs;
      const bar = (a.gridBeats >> 2) !== this._bars;
      this._drops = a.dropCount; this._songs = a.songCount; this._bars = a.gridBeats >> 2;
      if (!this.set.auto) return;
      if (drop && this.since > 5) return this.next({ fade: 0.35 });          // the drop: slam into something new
      if (song && this.since > 5) return this.next({ fade: 1.2 });
      if (this.since > this.nextIn) {
        // time's up: wait for the start of a bar so the change lands with the music (but don't wait forever)
        this._waiting += dt;
        if (bar || !(a.bpm && a.tempoConf > 0.35) || this._waiting > 5) this.next();
      }
    }
  }
  window.Director = Director;
})();
