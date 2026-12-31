/* FAR OUT - settings, input, UI and the main loop */
(function () {
  const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
  const canvas = $('#gl');
  const desk = window.desk || null;            // the Electron bridge (electron/preload.js); null in a browser
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------------------------------------------------------------- settings (remembered between visits) */
  const KEY = 'farout.settings';
  // Deliberately not tied to the system's "reduce motion" switch: plenty of people turn window animations off and still
  // open a visualizer to be dazzled. The start card offers "start gently" instead.
  const DEFAULTS = {
    intensity: 1, speed: 1, trails: 0.5, colorSpeed: 1, exposure: 1, soft: false,
    palette: 'rainbow', palAuto: false, mirror: 0, quality: 'auto',
    auto: true, pace: 'normal', onlyFavs: false, surprises: true, favs: [], skips: [], trips: [],
    sensitivity: 1, volume: 0.5, muted: false, tips: true, onTop: false,
  };
  const LIMITS = { intensity: [0, 1.5], speed: [0.2, 2], trails: [0, 1], colorSpeed: [0, 3], exposure: [0.4, 1.8], sensitivity: [0.4, 2.5], volume: [0, 1], mirror: [0, 12] };
  const CHOICES = { palette: Scenes.PALETTES.map((p) => p.id), pace: ['slow', 'normal', 'fast'], quality: ['auto', 'low', 'medium', 'high', 'ultra'] };

  function loadSettings() {
    const out = structuredClone(DEFAULTS);
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { /* private mode or damaged: start fresh */ }
    for (const k in DEFAULTS) {
      const v = saved[k], d = DEFAULTS[k];
      if (k === 'trips') out.trips = (Array.isArray(v) ? v : []).map(Scenes.sanitize).filter(Boolean);
      else if (Array.isArray(d)) out[k] = (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string');
      else if (typeof v !== typeof d || (CHOICES[k] && !CHOICES[k].includes(v))) continue;
      else out[k] = LIMITS[k] ? (isFinite(v) ? clamp(v, ...LIMITS[k]) : d) : v;
    }
    return out;
  }
  const set = loadSettings();
  let saveTimer = 0;
  const saveNow = () => { clearTimeout(saveTimer); saveTimer = 0; try { localStorage.setItem(KEY, JSON.stringify(set)); } catch (e) { /* not fatal */ } };
  const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 300); };
  addEventListener('pagehide', () => { if (saveTimer) saveNow(); });

  /* ---------------------------------------------------------------- parts */
  const audio = new AudioEngine();
  const director = new Director(set);
  const renderer = new Renderer(canvas);
  const clock = Renderer.newClock();
  if (renderer.error) { $('#glError').textContent = renderer.error; $('#glError').hidden = false; }

  /** change a setting from anywhere: updates the controls, applies it, remembers it */
  function change(key, value) {
    set[key] = LIMITS[key] ? clamp(value, ...LIMITS[key]) : value;
    apply(key); syncControls(key); save();
  }
  function apply(key) {
    if (key === 'palette') renderer.setPalette(set.palette);
    else if (key === 'sensitivity') audio.sensitivity = set.sensitivity;
    else if (key === 'volume' || key === 'muted') audio.setVolume(set.volume, set.muted);
    else if (key === 'quality') { autoScale.reset(); needsResize = true; resizeAt = 0; }
    else if (key === 'pace') director._nextIn();
    else if (key === 'onTop' && desk) desk.onTop(set.onTop);
  }

  /* ---------------------------------------------------------------- messages */
  let toastTimer = 0;
  /** a small note at the edge, only ever in answer to something the user did. force: matters even with tips off */
  function toast(msg, force) {
    if (!set.tips && !force) return;
    const el = $('#toast');
    el.textContent = msg; el.classList.toggle('force', !!force); el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), force ? 4000 : 1600);
  }

  /* ---------------------------------------------------------------- choosing a source */
  const overlay = $('#overlay');
  const overlayOpen = () => !overlay.classList.contains('hidden');
  function showOverlay(msg, busy) {
    overlay.classList.remove('hidden'); overlay.inert = false;
    const el = $('#overlayMsg');
    el.textContent = msg || ''; el.hidden = !msg; el.classList.toggle('busy', !!busy);
    updateActive();
  }
  function hideOverlay() { overlay.classList.add('hidden'); overlay.inert = true; updateActive(); }

  let capturing = false;
  async function startCapture() {
    if (capturing) return false;
    capturing = true;
    try {
      await audio.useCapture({ dropVideo: !!desk });
      started();
      return true;
    } catch (e) {
      console.warn(e);
      if (e.code === 'NO_AUDIO_TRACK') showOverlay(desk ? 'Windows didn\'t hand over any sound. Check that a playback device is connected, then try again.' : 'That share came without sound. Pick the tab that\'s playing and switch on "Also share tab audio", or pick Entire screen and switch on "Also share system audio".');
      else if (e.name === 'NotAllowedError' || e.name === 'AbortError') showOverlay(desk ? 'Windows blocked listening. Try again, or use the microphone.' : 'Nothing was shared, so there\'s nothing to listen to yet. Try again when you\'re ready.');
      else showOverlay('Couldn\'t listen in: ' + (e.message || e.name));
      return false;
    } finally { capturing = false; }
  }
  async function startMic() {
    try { await audio.useMic($('#deviceSel').value || undefined); await listDevices(); started(); }
    catch (e) {
      showOverlay(e.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it for this page in the browser\'s address bar, then try again.'
        : e.name === 'NotFoundError' || e.name === 'OverconstrainedError' ? 'No microphone or line-in found. Plug one in, or pick another way to listen.' : 'Couldn\'t open the microphone: ' + (e.message || e.name));
    }
  }
  function startDemo() { audio.startDemo(); started(); if (set.muted) toast('Demo is muted. Press M to hear it', true); }
  async function startFiles(files) {
    const ok = [...files].filter((f) => /^audio\//.test(f.type) || /\.(mp3|flac|wav|ogg|opus|m4a|aac|weba?|mp4)$/i.test(f.name));
    if (!ok.length) return showOverlay('Those don\'t look like music files. MP3, FLAC, WAV, OGG and M4A all work.');
    ok.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    try { await audio.playFiles(ok); started(); } catch (e) { showOverlay(e.message); }
  }
  function justWatch() { audio.stop(); started(); }
  function started() { hintDismissed = false; hideOverlay(); syncSound(); }

  // Electron calls this at launch, and again whenever we ask it to via desk.capture() (it supplies the "user gesture")
  window.__autoStart = startCapture;
  let retries = 0;
  audio.onEnded = (mode) => {
    syncSound();
    if (desk && mode === 'capture' && retries++ < 5) { setTimeout(() => desk.capture(), 700 * retries); return; }
    showOverlay(mode === 'mic' ? 'The microphone was unplugged. Pick another way to listen.' : 'Sharing stopped. Pick something to listen to and the trip goes on.');
  };
  setInterval(() => { if (audio.presence > 0.5) retries = 0; }, 5000);
  if (navigator.mediaDevices) {
    let t = 0;
    navigator.mediaDevices.addEventListener('devicechange', () => {
      listDevices();
      // headphones plugged in? Windows moved the music to another device, so follow it
      if (desk && audio.mode === 'capture') { clearTimeout(t); t = setTimeout(() => desk.capture(), 1200); }
    });
  }

  async function listDevices() {
    try {
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.label);
      const sel = $('#deviceSel'), prev = sel.value;
      sel.replaceChildren(new Option('Default input', ''), ...devs.map((d) => new Option(d.label, d.deviceId)));
      sel.value = prev; if (sel.selectedIndex < 0) sel.selectedIndex = 0;
      $('#deviceRow').hidden = devs.length === 0;
      const mix = devs.find((d) => /stereo mix|what u hear|loopback/i.test(d.label));
      $('#deviceHint').textContent = mix ? `"${mix.label}" hears everything this computer plays.` : '';
    } catch (e) { /* no device access: the default input still works */ }
  }

  /* ---------------------------------------------------------------- keep the screen awake while there's music */
  let wakeLock = null, wakeBusy = false;
  async function wakeWatch() {
    const want = audio.mode !== 'idle' && audio.silentTime < 600 && !document.hidden;
    if (want && !wakeLock && !wakeBusy && navigator.wakeLock) {
      wakeBusy = true;
      try { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.onrelease = () => { wakeLock = null; }; } catch (e) { /* not fatal */ }
      wakeBusy = false;
    } else if (!want && wakeLock) wakeLock.release();
  }
  setInterval(wakeWatch, 4000);

  /* ---------------------------------------------------------------- when to show the controls */
  let hudTimer = 0, overUI = false, lastXY = null;
  const panelOpen = () => document.body.classList.contains('panel');
  function updateActive(poke) {
    const stay = overlayOpen() || panelOpen() || overUI;
    document.body.classList.toggle('choosing', overlayOpen());
    clearTimeout(hudTimer);
    if (poke || stay) document.body.classList.add('active');
    if (!stay) hudTimer = setTimeout(() => document.body.classList.remove('active'), 2600);
  }
  addEventListener('pointermove', (e) => {
    // browsers send phantom moves when things change under a still mouse; only a real move brings the controls up
    if (lastXY && Math.hypot(e.screenX - lastXY[0], e.screenY - lastXY[1]) < 3) return;
    lastXY = [e.screenX, e.screenY];
    overUI = !!(e.target.closest && e.target.closest('#hud, #panel, #hint'));
    updateActive(true);
  });
  document.addEventListener('mouseleave', () => { overUI = false; updateActive(); });

  /* ---------------------------------------------------------------- painting and bending with the mouse */
  const mouse = { x: 0, y: 0, px: 0, py: 0, paint: false, dab: false, well: 0, pull: false };
  function toScene(e) {
    const r = canvas.getBoundingClientRect(), h = r.height / 2;
    let x = (e.clientX - r.left - r.width / 2) / h, y = -(e.clientY - r.top - h) / h;
    const n = set.mirror;                                   // the picture is folded, so fold the pointer the same way
    if (n === 2) x = Math.abs(x);
    else if (n > 2) {
      const a0 = Math.sin(clock.phase * 0.05) * Math.PI, seg = Math.PI * 2 / n, rad = Math.hypot(x, y);
      let a = Math.atan2(y, x) - a0; a = Math.abs(((a % seg) + seg) % seg - seg / 2);
      x = rad * Math.cos(a); y = rad * Math.sin(a);
    }
    mouse.x = x; mouse.y = y;
  }
  canvas.addEventListener('pointermove', toScene);
  canvas.addEventListener('pointerdown', (e) => {
    toScene(e); mouse.px = mouse.x; mouse.py = mouse.y;
    if (e.button === 2) mouse.pull = true; else if (e.button === 0) mouse.paint = mouse.dab = true;   // dab: even a flick that's over before the next frame leaves a mark
    canvas.setPointerCapture(e.pointerId);
    if (e.pointerType !== 'mouse') updateActive(true);
  });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(t, () => { mouse.paint = mouse.pull = false; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('dblclick', toggleFullscreen);

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  }

  /* ---------------------------------------------------------------- the drawer */
  function openPanel(tab) {
    if (tab && panelOpen() && $(`#tab-${tab}`).getAttribute('aria-selected') === 'true') return closePanel();   // same key again closes it
    document.body.classList.remove('nohud'); document.body.classList.add('panel'); $('#panel').inert = false;
    showTab(tab || 'scenes'); updateActive();
  }
  function closePanel() { document.body.classList.remove('panel'); $('#panel').inert = true; overUI = false; updateActive(true); }
  function showTab(name) {
    for (const t of $$('[role=tab]')) {
      const on = t.dataset.tab === name;
      t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; $('#p-' + t.dataset.tab).hidden = !on;
    }
    if (name === 'scenes') { drawGallery(); const now = $('.tile.now'); if (now) now.scrollIntoView({ block: 'nearest' }); }
  }
  for (const t of $$('[role=tab]')) t.onclick = () => showTab(t.dataset.tab);
  $('[role=tablist]').addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return;
    const tabs = $$('[role=tab]'), i = (tabs.indexOf(document.activeElement) + d + tabs.length) % tabs.length;
    showTab(tabs[i].dataset.tab); tabs[i].focus(); e.preventDefault(); e.stopPropagation();
  });

  /* ---- controls <-> settings: anything with data-set / data-seg looks after itself */
  function syncControls(key) {
    for (const el of $$(key ? `[data-set="${key}"]` : '[data-set]')) { const v = set[el.dataset.set]; if (el.type === 'checkbox') el.checked = v; else el.value = v; }
    for (const el of $$(key ? `[data-seg="${key}"]` : '[data-seg]')) for (const b of el.children) { const on = b.dataset.v === String(set[el.dataset.seg]); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
    if (!key || key === 'auto') $('#btnAuto').setAttribute('aria-pressed', set.auto);
    if (!key || key === 'soft') $('#btnCalm').setAttribute('aria-pressed', set.soft), $('#btnCalm').textContent = set.soft ? 'gentle start is on' : 'start gently';
    if (!key || key === 'palette') {
      $('#swatch').style.background = Scenes.paletteCSS(Scenes.PALETTES.find((p) => p.id === set.palette));
      for (const b of $('#palettes').children) b.setAttribute('aria-pressed', b.dataset.id === set.palette);
    }
    if (!key || key === 'favs' || key === 'skips' || key === 'trips') syncTiles();
  }
  for (const el of $$('[data-set]')) el.addEventListener('input', () => change(el.dataset.set, el.type === 'checkbox' ? el.checked : +el.value));
  for (const el of $$('[data-seg]')) for (const b of el.children) b.onclick = () => change(el.dataset.seg, typeof DEFAULTS[el.dataset.seg] === 'number' ? +b.dataset.v : b.dataset.v);
  for (const p of Scenes.PALETTES) {
    const b = document.createElement('button'), i = document.createElement('i');
    b.dataset.id = p.id; i.style.background = Scenes.paletteCSS(p); b.append(i, p.name);
    b.onclick = () => { change('palAuto', false); change('palette', p.id); };
    $('#palettes').append(b);
  }
  $('#btnReset').onclick = () => { for (const k of ['palette', 'palAuto', 'mirror', 'intensity', 'speed', 'trails', 'colorSpeed', 'exposure', 'soft']) change(k, DEFAULTS[k]); };

  /* ---- gallery */
  const tiles = new Map(), previews = new Map();   // scene id -> tile element / ImageData
  let previewQueue = [];
  const icon = (id) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#' + id); s.append(u); return s; };

  function makeTile(scene) {
    const el = document.createElement('div'); el.className = 'tile'; el.dataset.id = scene.id;
    const go = document.createElement('button'), cv = document.createElement('canvas'), name = document.createElement('span');
    go.className = 'go'; cv.width = 208; cv.height = 117; name.textContent = scene.name; go.append(cv, name);
    go.onclick = () => director.go(scene, { fade: 1.2 });
    const love = document.createElement('button'), skip = document.createElement('button');
    love.className = 'act love'; love.append(icon('i-heart')); love.title = 'Favourite: comes up more often'; love.setAttribute('aria-label', 'Favourite ' + scene.name);
    love.onclick = () => toggleFav(scene);
    skip.className = 'act skip'; skip.append(icon(scene.custom ? 'i-bin' : 'i-hide'));
    skip.title = scene.custom ? 'Delete this scene' : 'Leave out of the auto-journey'; skip.setAttribute('aria-label', skip.title + ': ' + scene.name);
    skip.onclick = () => {
      if (!scene.custom) return toggleSkip(scene);
      if (skip.classList.contains('sure')) return deleteTrip(scene);
      skip.classList.add('sure'); skip.textContent = 'Delete?';
      setTimeout(() => { skip.classList.remove('sure'); skip.replaceChildren(icon('i-bin')); }, 2500);
    };
    el.append(go, love, skip);
    return el;
  }
  function drawGallery() {
    const g = $('#gallery'), scroll = $('#p-scenes').scrollTop;
    g.replaceChildren();
    const group = (title, scenes) => {
      if (!scenes.length) return;
      const h = document.createElement('h2'), grid = document.createElement('div'); h.textContent = title; grid.className = 'grid';
      for (const s of scenes) {
        let t = tiles.get(s.id); if (!t) tiles.set(s.id, t = makeTile(s));
        grid.append(t);
        if (!previews.has(s.id) && !previewQueue.includes(s)) previewQueue.push(s);
      }
      g.append(h, grid);
    };
    group('Made up along the way', set.trips);
    group('Scenes', Scenes.list);
    syncTiles(); $('#p-scenes').scrollTop = scroll;
  }
  function syncTiles() {
    for (const [id, el] of tiles) {
      const fav = set.favs.includes(id), off = set.skips.includes(id);
      el.classList.toggle('now', director.scene.id === id); el.classList.toggle('off', off);
      el.querySelector('.love').setAttribute('aria-pressed', fav);
      const sk = el.querySelector('.skip'); if (!director.find(id)?.custom) sk.setAttribute('aria-pressed', off);
    }
    const s = director.scene;
    $('#btnLove').setAttribute('aria-pressed', set.favs.includes(s.id));
    $('#sceneName').textContent = s.name;
  }
  function toggleFav(scene = director.scene) {
    const on = !set.favs.includes(scene.id);
    if (on && scene.custom && !set.trips.some((t) => t.id === scene.id)) { change('trips', [scene, ...set.trips].slice(0, 60)); if (panelOpen()) drawGallery(); }
    change('favs', on ? [...set.favs, scene.id] : set.favs.filter((x) => x !== scene.id));
    if (on && set.skips.includes(scene.id)) change('skips', set.skips.filter((x) => x !== scene.id));
    return on;
  }
  function toggleSkip(scene) {
    const on = !set.skips.includes(scene.id);
    change('skips', on ? [...set.skips, scene.id] : set.skips.filter((x) => x !== scene.id));
    if (on && set.favs.includes(scene.id)) change('favs', set.favs.filter((x) => x !== scene.id));
    return on;
  }
  function deleteTrip(scene) {
    change('trips', set.trips.filter((t) => t.id !== scene.id)); change('favs', set.favs.filter((x) => x !== scene.id));
    tiles.delete(scene.id); previews.delete(scene.id); drawGallery();
  }
  /** previews are rendered one per frame while the gallery is open, so the show never stutters */
  const previewAudio = { tex: new Uint8Array(AUDIO_TEX_W * 2), bass: 0, mid: 0, high: 0, energy: 0, beat: 0, flux: 0, pulse: 0, drop: 0, beatCount: 0 };
  function stepPreviews() {
    if (!previewQueue.length || !panelOpen()) return;
    const s = previewQueue.shift(), img = renderer.preview(s, previewAudio, ambient), t = tiles.get(s.id);
    if (img) { previews.set(s.id, img); if (t) t.querySelector('canvas').getContext('2d').putImageData(img, 0, 0); }
  }

  director.onChange = () => syncTiles();
  function journeyColors() { if (set.palAuto) change('palette', Scenes.PALETTES[(Math.random() * Scenes.PALETTES.length) | 0].id); }

  /* ---- sound tab */
  const meter = $('#meter').getContext('2d');
  function syncSound() {
    const m = audio.mode, own = m === 'demo' || m === 'file';
    $('#srcLine').textContent = { idle: 'Not listening to anything. The visuals are drifting on their own.', capture: 'Listening to ' + audio.label + '.', mic: 'Listening through ' + audio.label + '.', demo: 'Playing the built-in demo beat.', file: 'Playing ' + audio.label + '.' }[m];
    $('#fileRow').hidden = m !== 'file'; $('#volRow').hidden = !own;
    $('#playIcon').setAttribute('href', audio.paused ? '#i-play' : '#i-pause');
  }
  audio.onTrack = syncSound;
  function drawMeter() {
    const w = 640, h = 150, n = 64, bw = w / n;
    meter.clearRect(0, 0, w, h);
    for (let i = 0; i < n; i++) {
      let v = 0; for (let j = 0; j < 8; j++) v = Math.max(v, audio.tex[i * 8 + j]);
      const bh = Math.max(3, v / 255 * (h - 12));
      meter.fillStyle = `hsl(${300 - i * 4} 90% ${55 + audio.beat * 20}%)`; meter.fillRect(i * bw + 1.5, h - bh, bw - 3, bh);
    }
    const note = audio.mode === 'idle' ? '' : audio.presence < 0.4 ? (audio.heard ? 'Quiet right now.' : 'No sound yet. Is the music playing?')
      : audio.bpm && audio.tempoConf > 0.35 ? `Hearing music, about ${Math.round(audio.bpm)} beats a minute.` : 'Hearing music.';
    if ($('#meterNote').textContent !== note) $('#meterNote').textContent = note;
  }
  const bars = $$('#miniMeter i');

  /* ---------------------------------------------------------------- pictures and clips */
  let snapWanted = false;
  const stamp = () => new Date().toLocaleString('sv').replace(' ', '_').replace(/:/g, '-');
  function download(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  function snap() { snapWanted = true; }
  function takeSnap() {   // must run right after drawing, while the canvas still holds the frame
    snapWanted = false;
    canvas.toBlob((b) => { if (b) { download(b, `far-out_${director.scene.id}_${stamp()}.png`); toast('Picture saved'); } }, 'image/png');
  }

  const CLIP_MAX = 300;   // seconds; clips are held in memory until you stop
  let rec = null;
  function toggleRecord() { if (rec) rec.stop(); else startRecord(); }
  function startRecord() {
    if (!window.MediaRecorder || !canvas.captureStream) return toast('This browser can\'t record', true);
    const tap = audio.tapStream(), stream = canvas.captureStream(60);
    if (tap) for (const t of tap.stream.getAudioTracks()) stream.addTrack(t);
    const types = ['video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm'].filter((t) => MediaRecorder.isTypeSupported(t));
    const chunks = [], began = performance.now();
    const done = () => { stream.getTracks().forEach((t) => t.stop()); if (tap) tap.release(); renderer.frozen = false; needsResize = true; resizeAt = 0; if (rec) clearInterval(rec.timer); rec = null; syncRec(); };
    const begin = (i) => {
      if (i >= types.length) { done(); return toast('Recording isn\'t working in this browser', true); }
      const r = new MediaRecorder(stream, { mimeType: types[i], videoBitsPerSecond: Math.min(24e6, renderer.W * renderer.H * 9) });
      let failed = false;
      r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      r.onerror = () => { failed = true; };
      r.onstop = () => {
        if (failed && !chunks.length) return begin(i + 1);     // the encoder refused this size or format: try the next one
        const type = types[i].split(';')[0]; done();
        if (chunks.length) { download(new Blob(chunks, { type }), `far-out_${stamp()}.${type.split('/')[1]}`); toast('Clip saved', true); }
      };
      renderer.frozen = true; r.start(1000);
      if (rec) clearInterval(rec.timer);
      rec = { stop: () => r.state !== 'inactive' && r.stop(), timer: setInterval(() => { syncRec(); if (performance.now() - began > CLIP_MAX * 1000) rec.stop(); }, 500), began };
      syncRec();
    };
    begin(0);
  }
  function syncRec() {
    const s = rec ? Math.floor((performance.now() - rec.began) / 1000) : 0;
    $('#recDot').hidden = !rec; $('#btnRec').classList.toggle('on', !!rec);
    $('#recLabel').textContent = rec ? `Stop (${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')})` : 'Record clip';
  }

  /* ---------------------------------------------------------------- keyboard and buttons */
  const cycle = (list, now, d = 1) => list[(list.indexOf(now) + d + list.length) % list.length];
  const nextPalette = () => { change('palAuto', false); change('palette', cycle(CHOICES.palette, set.palette)); toast(Scenes.PALETTES.find((p) => p.id === set.palette).name); };
  const nudge = (d) => { change('intensity', Math.round((set.intensity + d) * 100) / 100); toast('Intensity ' + Math.round(set.intensity * 100) + '%'); };
  const love = () => toast(toggleFav() ? (director.scene.custom ? 'Saved to your scenes' : 'Added to favourites') : 'Removed from favourites');
  const pickFiles = () => $('#fileInput').click();

  const KEYS = {
    ' ': () => director.next({ fade: 1.6 }), arrowright: () => director.next({ fade: 1.6 }), n: () => director.next({ fade: 1.6 }), arrowleft: () => director.back(),
    x: () => director.surprise(), l: love,
    delete: () => { const s = director.scene; if (s.custom || !set.skips.includes(s.id)) { if (s.custom) deleteTrip(s); else toggleSkip(s); toast(s.name + ' won\'t come back'); } director.go(director.choose(), { fade: 1.2 }); },
    a: () => { change('auto', !set.auto); toast(set.auto ? 'Auto-journey on' : 'Staying on this scene'); },
    v: nextPalette,
    k: () => { change('mirror', cycle([0, 2, 4, 6, 8, 12], set.mirror)); toast(set.mirror ? `Mirror: ${set.mirror} ways` : 'Mirror off'); },
    '[': () => nudge(-0.15), ']': () => nudge(0.15),
    f: toggleFullscreen, f11: desk ? toggleFullscreen : null,
    h: () => { const off = document.body.classList.toggle('nohud'); if (off) { closePanel(); document.body.classList.remove('active'); toast('Everything\'s hidden. Press H to bring it back', true); } else updateActive(true); },
    g: () => openPanel('scenes'), t: () => openPanel('look'), '?': () => openPanel('help'), '/': () => openPanel('help'),
    s: snap, r: toggleRecord,
    c: () => { closePanel(); showOverlay(''); }, o: pickFiles, d: startDemo,
    p: () => { audio.togglePause(); syncSound(); },
    m: () => { if (audio.mode === 'demo' || audio.mode === 'file') { change('muted', !set.muted); toast(set.muted ? 'Muted' : 'Sound on'); } else toast('Your music plays from its own app, so mute it there'); },
    q: () => { change('quality', cycle(CHOICES.quality, set.quality)); toast('Picture quality: ' + set.quality); },
    escape: () => { if (overlayOpen()) hideOverlay(); else if (panelOpen()) closePanel(); },
  };
  '1234567890'.split('').forEach((k, i) => { KEYS[k] = () => director.go(Scenes.list[i], { fade: 1.2 }); });

  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    audio.resume();
    const k = e.key.toLowerCase(), el = e.target, tag = el.tagName;
    if (k === 'tab') { document.body.classList.remove('nohud'); return updateActive(true); }          // keyboard users need to see what they're on
    if (tag === 'SELECT' && k !== 'escape') return;
    if (tag === 'INPUT' && el.type === 'range' && /^(arrow|home|end|page)/.test(k)) return;          // the slider's own keys
    if ((tag === 'BUTTON' || el.type === 'checkbox') && (k === ' ' || k === 'enter')) return;               // pressing the focused control
    if (e.repeat && !/^[[\]]$/.test(k)) return;
    if (overlayOpen() && !/^(escape|f|f11|c|d|o)$/.test(k)) return;                                   // the start card has the floor
    const act = Object.hasOwn(KEYS, k) && KEYS[k];
    if (act) { e.preventDefault(); act(); }
  });
  // after a mouse click, give the keyboard back to the shortcuts (otherwise Space would press the same button again)
  document.addEventListener('click', (e) => { audio.resume(); const b = e.detail > 0 && e.target.closest && e.target.closest('button, input[type=range], input[type=checkbox]'); if (b) b.blur(); });

  const on = (sel, fn) => { $(sel).onclick = fn; };
  on('#btnCapture', startCapture); on('#btnMic', startMic); on('#btnDemo', startDemo); on('#btnFiles', pickFiles); on('#btnWatch', justWatch); on('#btnClose', hideOverlay);
  on('#btnCalm', () => { const calm = !set.soft; change('soft', calm); change('intensity', calm ? 0.4 : 1); });
  on('#btnPrev', () => director.back()); on('#btnNext', () => director.next({ fade: 1.6 })); on('#sceneName', () => openPanel('scenes'));
  on('#btnLove', love); on('#btnSurprise', () => director.surprise()); on('#btnAuto', KEYS.a); on('#btnColor', nextPalette);
  on('#btnTune', () => openPanel('look')); on('#btnSound', () => openPanel('sound')); on('#btnFull', toggleFullscreen); on('#btnPanelClose', closePanel);
  on('#btnChange', KEYS.c); on('#hintPick', () => { hintDismissed = true; KEYS.c(); }); on('#hintClose', () => { hintDismissed = true; overUI = false; });
  on('#btnSnap', snap); on('#btnRec', toggleRecord);
  on('#btnFilePrev', () => audio.skipFile(-1)); on('#btnFileNext', () => audio.skipFile(1)); on('#btnFilePlay', KEYS.p);
  $('#fileInput').onchange = (e) => { if (e.target.files.length) startFiles(e.target.files); e.target.value = ''; };

  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  addEventListener('dragenter', (e) => { if (hasFiles(e)) { dragDepth++; $('#drop').hidden = false; } });
  addEventListener('dragleave', (e) => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; $('#drop').hidden = true; } });
  addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth = 0; $('#drop').hidden = true; startFiles(e.dataTransfer.files); });

  /* ---------------------------------------------------------------- "I can't hear anything" */
  let hintDismissed = false;
  function updateHint() {
    // Only if this source has never made a sound. Music that stops is just a pause, and the visuals mellow out by themselves.
    const lost = (audio.mode === 'capture' || audio.mode === 'mic') && !audio.heard && audio.silentTime > 5 && !hintDismissed && !overlayOpen() && !(desk && audio.silentTime > 14);
    if ($('#hint').hidden === !lost) return;
    $('#hint').hidden = !lost;
    $('#hintText').textContent = desk ? 'All ears. Play something in any app and it\'ll show up here.' : audio.mode === 'mic' ? 'Nothing coming through the microphone yet.' : 'No sound yet. Is it playing, and was "Also share tab audio" on?';
    $('#hintPick').hidden = !!desk;
  }

  /* ---------------------------------------------------------------- picture quality */
  let needsResize = true, resizeAt = 0;
  addEventListener('resize', () => { needsResize = true; resizeAt = performance.now(); });
  /* "Auto" looks for the highest resolution this GPU can hold: steps down when frames run late, and after a good
   * stretch tries one step up again, waiting longer each time that doesn't work out. */
  const autoScale = {
    scale: 1, ema: 1 / 60, clock: 0, late: 0, good: 0, patience: 20, tried: false,
    reset() { this.scale = 1; this.late = this.good = 0; this.patience = 20; this.tried = false; this.ema = 1 / 60; },
    step(dt) {
      // a quarter second between frames isn't a slow GPU, it's the browser napping because the window is covered
      if (dt > 0.25) { this.ema = 1 / 60; this.late = this.clock = 0; return; }
      this.ema += (dt - this.ema) * 0.05; this.clock += dt;
      if (this.clock < 1) return; this.clock = 0;
      if (set.quality !== 'auto' || document.hidden || rec) return;
      if (this.ema > 0.024) {
        this.good = 0;
        if (++this.late >= 3 && this.scale > 0.36) {
          if (this.tried) { this.patience = Math.min(600, this.patience * 3); this.tried = false; }
          this.scale = Math.max(0.35, this.scale * 0.8); this.late = 0; this.ema = 1 / 60; needsResize = true; resizeAt = 0;
        }
      } else {
        this.late = 0;
        if (this.scale < 1 && ++this.good > this.patience) { this.scale = Math.min(1, this.scale * 1.25); this.tried = true; this.good = 0; needsResize = true; resizeAt = 0; }
      }
    },
  };
  const QUALITY = { auto: [1, 2560], low: [0.5, 1920], medium: [0.75, 1920], high: [1, 1920], ultra: [1, 7680] };
  function doResize() { needsResize = false; const [s, max] = QUALITY[set.quality]; renderer.resize(set.quality === 'auto' ? autoScale.scale : s, max); }

  /* ---------------------------------------------------------------- main loop */
  /** a made-up gentle beat: keeps the landing page, pauses and previews alive (never fed back into the real analysis) */
  function ambient(f, t) {
    const bp = Math.pow(Math.max(0, Math.sin(t * 1.9 * Math.PI)), 6), N = AUDIO_TEX_W;
    for (let j = 0; j < N; j++) {
      const u = j / N;
      const v = (0.55 + 0.45 * Math.sin(t * 1.3 + u * 18)) * (1 - u * 0.7) * (0.35 + 0.65 * bp * (1 - u) + 0.25) + 0.15 * Math.sin(t * 3 + u * 40) ** 2;
      f.tex[j] = clamp(v * 220, 0, 255);
      f.tex[N + j] = 128 + Math.sin(u * 40 + t * 3) * 50 * (0.4 + bp) + Math.sin(u * 13 - t) * 30;
    }
    f.bass = 0.4 + 0.5 * bp; f.mid = 0.45 + 0.2 * Math.sin(t); f.high = 0.35 + 0.2 * Math.sin(t * 1.7);
    f.energy = 0.45 + 0.25 * bp; f.beat = bp * 0.8; f.flux = 0; f.pulse = bp * 0.7; f.drop = 0;
  }

  // what the renderer sees: the real analysis, eased into the ambient drift when it's quiet, softened if asked
  const F = { tex: new Uint8Array(AUDIO_TEX_W * 2), bass: 0, mid: 0, high: 0, energy: 0, beat: 0, flux: 0, pulse: 0, drop: 0, beatCount: 0 };
  const A = structuredClone(F), slow = new Float32Array(AUDIO_TEX_W);
  const LEVELS = ['bass', 'mid', 'high', 'energy', 'beat', 'flux', 'pulse', 'drop'];
  let softBeat = 0, quietT = 0;
  function composeFrame(dt) {
    const idle = audio.mode === 'idle', real = idle ? 0 : audio.presence, prevDrop = F.drop;
    // paused music breathes at half strength; the landing page gets the full show
    const amb = 1 - real, scale = idle ? 1 : 0.55;
    if (amb > 0.01) { quietT += dt * (idle ? 1 : 0.45); ambient(A, quietT); }
    const was = { ...F, tex: null };
    for (const k of LEVELS) F[k] = audio[k] * real + (amb > 0.01 ? A[k] * amb * scale : 0);
    F.beatCount = audio.beatCount;
    for (let j = 0; j < F.tex.length; j++) {
      const rest = j < AUDIO_TEX_W ? 0 : 128;
      F.tex[j] = rest + (audio.tex[j] - rest) * real + (amb > 0.01 ? (A.tex[j] - rest) * amb * scale : 0);
    }
    if (set.soft) {      // no sudden jumps in light: everything that drives brightness glides
      const g = 1 - Math.exp(-dt * 2.2);
      softBeat += (F.beat * 0.5 - softBeat) * (1 - Math.exp(-dt * 3)); F.beat = softBeat; F.flux = 0; F.drop = 0; F.pulse *= 0.4;
      for (const k of ['bass', 'mid', 'high', 'energy']) F[k] = was[k] + (F[k] - was[k]) * g;
      for (let j = 0; j < AUDIO_TEX_W; j++) F.tex[j] = slow[j] += (F.tex[j] - slow[j]) * g;
    } else {
      softBeat = F.beat; for (let j = 0; j < AUDIO_TEX_W; j++) slow[j] = F.tex[j];
      if (F.drop > prevDrop + 0.3) { clock.shock = set.intensity; clock.shockR = 0; }   // the drop: send a shockwave out from the middle
    }
  }

  const look = { params: director.params, layers: null, clock, level: 1 };
  /** advance everything by dt seconds and draw. The loop calls this; tests can too. */
  function step(dt) {
    audio.update(dt);
    const before = director.scene;
    director.update(dt, audio);
    if (director.scene !== before) journeyColors();
    composeFrame(dt);
    Renderer.tick(clock, dt, F, set.speed);

    mouse.well += ((mouse.pull ? 1 : 0) - mouse.well) * (1 - Math.exp(-dt * 6));
    // in mirror mode, crossing a fold makes the pointer jump: start a new stroke there instead of drawing a line across
    if (set.mirror && Math.hypot(mouse.x - mouse.px, mouse.y - mouse.py) > 0.6) { mouse.px = mouse.x; mouse.py = mouse.y; }
    look.layers = director.layers; look.speed = set.speed; look.trails = set.trails; look.colorSpeed = set.colorSpeed;
    look.intensity = set.intensity; look.punch = set.intensity; look.mirror = set.mirror; look.exposure = set.exposure;
    look.paint = mouse.paint || mouse.dab; look.brush = [mouse.px, mouse.py, mouse.x, mouse.y];
    look.well = mouse.well > 0.01 ? [mouse.x, mouse.y, mouse.well] : null;
    renderer.draw(look, F, dt);
    mouse.px = mouse.x; mouse.py = mouse.y; mouse.dab = false;
    if (snapWanted) takeSnap();
  }

  let last = performance.now(), uiClock = 0, avgDt = 1 / 60;
  function frame(now) {
    requestAnimationFrame(frame);
    const gap = (now - last) / 1000, dt = Math.min(gap, 0.1); last = now;
    if (dt <= 0 || !renderer.ok || renderer.lost) return;
    if (needsResize && now - resizeAt > 120) doResize();
    step(dt);
    stepPreviews();
    autoScale.step(gap);

    avgDt += (dt - avgDt) * 0.04; uiClock += dt;
    if (uiClock > 0.05 && document.body.classList.contains('active')) {
      uiClock = 0;
      const lv = [audio.bass, audio.lowmid, audio.mid, audio.high];
      bars.forEach((b, i) => { b.style.transform = `scaleY(${Math.max(0.12, lv[i] * audio.presence)})`; });
      if (panelOpen() && !$('#p-sound').hidden) drawMeter();
      if (panelOpen() && !$('#p-look').hidden) $('#perf').textContent = `${renderer.W} x ${renderer.H} at ${Math.round(1 / avgDt)} frames a second`;
    }
    updateHint();
  }

  /* ---------------------------------------------------------------- go */
  if (desk) {
    $('#captureHelp').className = 'steps plain'; $('#captureHelp').innerHTML = '<li>Hears everything your PC plays. Just hit play in any app.</li>';
    $('#onTopRow').hidden = false;
    showOverlay('Tuning in\u2026', true);
  } else if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    $('#btnCapture').disabled = true;
    $('#captureHelp').className = 'steps plain'; $('#captureHelp').innerHTML = '<li>Listening to other tabs needs Chrome or Edge on a computer, opened with <b>start-chrome.bat</b> (or over https). Playing files works anywhere.</li>';
  }
  for (const k in DEFAULTS) apply(k);
  syncControls(); syncSound(); updateActive(true);
  if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) listDevices();
  window.farout = { audio, set, director, renderer, clock, frame: F, step, change, startFiles };   // for tests, and for poking around in devtools
  if (renderer.ok) requestAnimationFrame(frame);
})();
