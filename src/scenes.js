/* Scenes, colour palettes, and the "surprise trip" generator.
 *
 * layers: which shapes to paint: [shape name, kaleidoscope folds (0 = none), strength]
 * zoom < 1 flows outward (tunnel), > 1 sucks inward. rot/swirl/warp/ripple/vortex/drift are how the trails move,
 * per 60 fps frame. decay = how long trails last. hue = how fast they change colour as they age. */
(function () {
  const DEFAULTS = { zoom: 0.99, rot: 0, swirl: 0, warp: 0.003, ripple: 0, vortex: 0, driftX: 0, driftY: 0, decay: 0.955, hue: 0.006, blur: 0.25, aberr: 1.1, bloom: 0.55 };
  const NUM_KEYS = Object.keys(DEFAULTS);

  const S = (name, layers, p) => Object.assign({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, layers: layers.map(([emit, kaleido = 0, w = 1]) => ({ emit, kaleido, w })) }, DEFAULTS, p);

  const SCENES = [
    S('Cosmic Halo',        [['halo']],          { zoom: 0.986, rot:  0.004, swirl:  0.012, warp: 0.0040, decay: 0.955, hue: 0.0060, blur: 0.30, aberr: 1.0, bloom: 0.55 }),
    S('Liquid Light Show',  [['liquid']],        { zoom: 0.996, rot:  0.001, swirl:  0.004, warp: 0.0060, vortex: 0.012, decay: 0.952, hue: 0.0030, blur: 0.40, aberr: 0.8, bloom: 0.55 }),
    S('Mandala Bloom',      [['halo', 8]],       { zoom: 0.990, rot: -0.006, swirl: -0.020, warp: 0.0030, decay: 0.960, hue: 0.0080, blur: 0.25, aberr: 1.2, bloom: 0.60 }),
    S('Hyperspace',         [['tunnel']],        { zoom: 0.982, rot:  0.002, swirl:  0.006, warp: 0.0025, decay: 0.962, hue: 0.0090, blur: 0.10, aberr: 1.6, bloom: 0.50 }),
    S('Flower of Life',     [['flower']],        { zoom: 0.988, rot:  0.002, swirl:  0.006, warp: 0.0015, ripple: 0.0020, decay: 0.940, hue: 0.0070, blur: 0.20, aberr: 1.1, bloom: 0.50 }),
    S('Soap Film Caverns',  [['cavern']],        { zoom: 0.984, rot:  0.002, swirl:  0.004, warp: 0.0020, decay: 0.930, hue: 0.0060, blur: 0.20, aberr: 1.4, bloom: 0.55 }),
    S('Lava Lamp Universe', [['blobs']],         { zoom: 0.994, rot:  0.002, swirl:  0.010, warp: 0.0070, decay: 0.965, hue: 0.0040, blur: 0.45, aberr: 0.7, bloom: 0.60 }),
    S('Sunflower Mind',     [['sunflower']],     { zoom: 0.991, rot:  0.003, swirl:  0.012, warp: 0.0015, decay: 0.945, hue: 0.0060, blur: 0.20, aberr: 1.0, bloom: 0.50 }),
    S('Peace Machine',      [['peace']],         { zoom: 0.980, rot:  0.003, swirl:  0.008, warp: 0.0025, decay: 0.955, hue: 0.0110, blur: 0.18, aberr: 1.4, bloom: 0.55 }),
    S('Media Player 2002',  [['bars']],          { zoom: 0.995, rot:  0.000, swirl:  0.000, warp: 0.0020, decay: 0.930, hue: 0.0040, blur: 0.15, aberr: 0.8, bloom: 0.45 }),
    S('Julia Dreams',       [['julia']],         { zoom: 0.992, rot:  0.003, swirl:  0.008, warp: 0.0030, decay: 0.945, hue: 0.0050, blur: 0.35, aberr: 0.8, bloom: 0.50 }),
    S('Crystal Cathedral',  [['julia', 6]],      { zoom: 0.985, rot:  0.005, swirl:  0.015, warp: 0.0020, decay: 0.950, hue: 0.0070, blur: 0.25, aberr: 1.4, bloom: 0.55 }),
    S('Kaleido Tunnel',     [['tunnel', 10]],    { zoom: 0.984, rot:  0.006, swirl: -0.010, warp: 0.0030, decay: 0.962, hue: 0.0060, blur: 0.10, aberr: 1.3, bloom: 0.55 }),
    S('Light Speed',        [['stars']],         { zoom: 0.972, rot:  0.002, swirl:  0.003, warp: 0.0010, decay: 0.950, hue: 0.0060, blur: 0.08, aberr: 1.8, bloom: 0.60 }),
    S('Inside a Jewel',     [['jewel']],         { zoom: 0.988, rot: -0.003, swirl:  0.008, warp: 0.0020, decay: 0.930, hue: 0.0060, blur: 0.22, aberr: 1.3, bloom: 0.50 }),
    S('Oil Mandala',        [['liquid', 6]],     { zoom: 0.990, rot:  0.003, swirl: -0.012, warp: 0.0040, decay: 0.950, hue: 0.0050, blur: 0.30, aberr: 1.0, bloom: 0.55 }),
    S('Acid Oscilloscope',  [['scope']],         { zoom: 0.993, rot:  0.010, swirl:  0.020, warp: 0.0040, decay: 0.968, hue: 0.0120, blur: 0.20, aberr: 1.4, bloom: 0.55 }),
    S('Scope Mandala',      [['scope', 7]],      { zoom: 0.990, rot: -0.008, swirl:  0.010, warp: 0.0020, decay: 0.955, hue: 0.0090, blur: 0.25, aberr: 1.2, bloom: 0.60 }),
    S('Three Stones',       [['moire']],         { zoom: 0.997, rot:  0.001, swirl:  0.004, warp: 0.0050, ripple: 0.0030, decay: 0.935, hue: 0.0050, blur: 0.35, aberr: 0.9, bloom: 0.45 }),
    S('Neon Labyrinth',     [['maze']],          { zoom: 0.990, rot:  0.002, swirl:  0.006, warp: 0.0020, decay: 0.940, hue: 0.0070, blur: 0.18, aberr: 1.3, bloom: 0.55 }),
    S('Blob Flower',        [['blobs', 5]],      { zoom: 0.989, rot:  0.004, swirl:  0.018, warp: 0.0050, decay: 0.960, hue: 0.0070, blur: 0.40, aberr: 1.0, bloom: 0.60 }),
    S('Bar Kaleidoscope',   [['bars', 12]],      { zoom: 0.984, rot:  0.006, swirl: -0.012, warp: 0.0030, decay: 0.950, hue: 0.0080, blur: 0.25, aberr: 1.3, bloom: 0.55 }),
    S('Rose Window',        [['jewel', 8]],      { zoom: 0.992, rot:  0.004, swirl: -0.008, warp: 0.0020, decay: 0.935, hue: 0.0080, blur: 0.22, aberr: 1.2, bloom: 0.55 }),
    S('Whirlpool Garden',   [['sunflower', 0, 0.8], ['scope', 4, 0.6]], { zoom: 0.994, rot: 0.002, swirl: 0.006, warp: 0.0040, vortex: 0.030, decay: 0.955, hue: 0.0080, blur: 0.25, aberr: 1.1, bloom: 0.55 }),
    S('Astral Plane',       [['stars', 0, 1], ['halo', 6, 0.7]],        { zoom: 0.980, rot: 0.004, swirl: 0.010, warp: 0.0020, decay: 0.955, hue: 0.0080, blur: 0.15, aberr: 1.5, bloom: 0.60 }),
    S('Melting Clock',      [['halo', 0, 0.9]],  { zoom: 1.006, rot: -0.004, swirl:  0.014, warp: 0.0060, ripple: 0.0040, driftY: 0.0030, decay: 0.960, hue: 0.0070, blur: 0.30, aberr: 1.0, bloom: 0.55 }),
    S('Coral Mandala',      [['cavern', 6]],     { zoom: 0.988, rot:  0.004, swirl:  0.010, warp: 0.0020, decay: 0.930, hue: 0.0070, blur: 0.20, aberr: 1.3, bloom: 0.55 }),
    S('Tune In, Drop Out',  [['moire', 5, 0.8], ['peace', 0, 0.9]],     { zoom: 0.985, rot: 0.003, swirl: -0.010, warp: 0.0030, decay: 0.940, hue: 0.0090, blur: 0.22, aberr: 1.2, bloom: 0.50 }),
  ];

  /* Palettes are colour wheels: the picture's hue picks a spot on the wheel. First and last colours meet, so any
   * list of colours loops smoothly. */
  const PALETTES = [
    { id: 'rainbow',    name: 'Full rainbow', stops: null },
    { id: 'tie-dye',    name: 'Tie-dye',      stops: ['#ff2d95', '#ff8a00', '#ffe600', '#19e3b1', '#2a7bff', '#a02bff'] },
    { id: 'blacklight', name: 'Blacklight',   stops: ['#ff1fd1', '#7a2cff', '#2b4dff', '#00f0ff', '#5dff3b', '#9b30ff'] },
    { id: 'sunset',     name: 'Desert sunset', stops: ['#ff3d57', '#ff7a2f', '#ffc53d', '#ff5fa2', '#8b3dff', '#d92b8a'] },
    { id: 'lagoon',     name: 'Lagoon',       stops: ['#00ffd0', '#00c8ff', '#2f6bff', '#6a4dff', '#13e0ff', '#7dffcf'] },
    { id: 'acid',       name: 'Acid test',    stops: ['#c8ff00', '#3dff5e', '#f6ff4a', '#ff36c7', '#8dff00', '#00ffb3'] },
    { id: 'lava',       name: 'Lava',         stops: ['#ff2a00', '#ff7b00', '#ffd000', '#ff4d1c', '#ff0f4f', '#ff9a1f'] },
    { id: 'mushroom',   name: 'Mushroom forest', stops: ['#e8503a', '#f2b45c', '#8fd14f', '#2fa88c', '#c77dff', '#f28f5c'] },
    { id: 'vapor',      name: 'Vapor',        stops: ['#ff71ce', '#b967ff', '#01cdfe', '#05ffa1', '#fffb96', '#ff9ad5'] },
    { id: 'silver',     name: 'Silver screen', stops: ['#ffffff', '#c9d2ff', '#ffffff', '#ffe9c9', '#ffffff', '#d6f2ff'] },
  ];

  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  /** 256 RGBA pixels: the palette's colour wheel */
  function paletteRamp(id) {
    const p = PALETTES.find((x) => x.id === id), out = new Float32Array(256 * 4);
    const stops = p && p.stops ? p.stops.map(hex) : [[255, 0, 0], [255, 255, 0], [0, 255, 0], [0, 255, 255], [0, 0, 255], [255, 0, 255]];
    for (let i = 0; i < 256; i++) {
      const x = i / 256 * stops.length, a = stops[x | 0], b = stops[((x | 0) + 1) % stops.length], f = x - (x | 0);
      for (let c = 0; c < 3; c++) out[i * 4 + c] = a[c] + (b[c] - a[c]) * f;
      out[i * 4 + 3] = 255;
    }
    return out;
  }
  const paletteCSS = (p) => 'linear-gradient(90deg, ' + (p.stops || ['#ff2b2b', '#ffd52b', '#2bff62', '#2bd5ff', '#5a2bff', '#ff2bd5']).join(', ') + ')';

  /* ---------------- surprise trips: roll a brand new scene that still has good taste */
  const ADJ = ['Velvet', 'Electric', 'Melting', 'Cosmic', 'Paisley', 'Astral', 'Neon', 'Purple', 'Liquid', 'Groovy', 'Infinite', 'Sunken', 'Holy', 'Backwards', 'Tangerine', 'Mellow', 'Quantum', 'Honey', 'Lunar', 'Fuzzy', 'Kaftan', 'Incense', 'Marmalade', 'Technicolor'];
  const NOUN = ['Comet', 'Garden', 'Cathedral', 'Jellyfish', 'Carousel', 'Mirage', 'Orchid', 'Satellite', 'Sitar', 'Volcano', 'Caterpillar', 'Lagoon', 'Temple', 'Moonbeam', 'Staircase', 'Tambourine', 'Submarine', 'Peacock', 'Avalanche', 'Daydream', 'Wormhole', 'Bus', 'Haze', 'Sunrise'];
  const pick = (a, rnd) => a[(rnd() * a.length) | 0];

  function surprise(rnd = Math.random) {
    const r = (a, b) => a + (b - a) * rnd(), sign = () => (rnd() < 0.5 ? -1 : 1), names = SHADERS.names;
    const folds = () => (rnd() < 0.45 ? 0 : pick([3, 4, 5, 6, 7, 8, 10, 12], rnd));
    const layers = [{ emit: pick(names, rnd), kaleido: folds(), w: 1 }];
    if (rnd() < 0.45) {
      const other = pick(names.filter((n) => n !== layers[0].emit), rnd);
      layers[0].w = 0.85; layers.push({ emit: other, kaleido: folds(), w: r(0.45, 0.8) });
    }
    const inward = rnd() < 0.15;
    return {
      id: 'trip-' + Date.now().toString(36) + ((rnd() * 1e6) | 0).toString(36), name: pick(ADJ, rnd) + ' ' + pick(NOUN, rnd), custom: true, layers,
      zoom: inward ? r(1.002, 1.010) : r(0.974, 0.996), rot: sign() * r(0, 0.009), swirl: sign() * r(0.002, 0.022), warp: r(0.001, 0.007),
      ripple: rnd() < 0.35 ? r(0.001, 0.005) : 0, vortex: rnd() < 0.3 ? sign() * r(0.01, 0.035) : 0,
      driftX: rnd() < 0.15 ? sign() * r(0.001, 0.003) : 0, driftY: rnd() < 0.15 ? sign() * r(0.001, 0.003) : 0,
      decay: r(0.930, 0.962), hue: r(0.003, 0.012), blur: r(0.1, 0.4), aberr: r(0.7, 1.7), bloom: r(0.45, 0.6),
    };
  }

  /** accept a saved scene only if every part of it still makes sense (settings can be edited or come from an old version) */
  function sanitize(o) {
    if (!o || typeof o.id !== 'string' || typeof o.name !== 'string' || !Array.isArray(o.layers)) return null;
    const layers = o.layers.filter((l) => l && SHADERS.names.includes(l.emit)).slice(0, 3).map((l) => ({ emit: l.emit, kaleido: Math.max(0, Math.min(16, Math.round(+l.kaleido) || 0)), w: Math.max(0, Math.min(1, isFinite(l.w) ? +l.w : 1)) }));
    if (!layers.length) return null;
    const out = { id: o.id, name: o.name.slice(0, 40), custom: true, layers };
    for (const k of NUM_KEYS) out[k] = typeof o[k] === 'number' && isFinite(o[k]) ? o[k] : DEFAULTS[k];
    out.decay = Math.max(0.8, Math.min(0.97, out.decay)); out.zoom = Math.max(0.94, Math.min(1.04, out.zoom));
    return out;
  }

  window.Scenes = { list: SCENES, PALETTES, NUM_KEYS, paletteRamp, paletteCSS, surprise, sanitize };
})();
