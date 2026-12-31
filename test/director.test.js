const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), vm = require('vm');
const window = {}; const ctx = vm.createContext({ window, Math, Date, isFinite, parseInt, Float32Array });
for (const f of ['shaders', 'scenes', 'director']) { vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', f + '.js'), 'utf8'), ctx); Object.assign(ctx, window); }
const { Scenes, SHADERS, Director } = window;

const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const settings = (o) => ({ auto: true, pace: 'normal', onlyFavs: false, surprises: false, favs: [], skips: [], trips: [], ...o });
const music = (o) => ({ dropCount: 0, songCount: 0, gridBeats: 0, bpm: 120, tempoConf: 1, ...o });
/** let `seconds` go by at 60 fps with a steady 120 bpm; returns [time, scene] for each change */
function play(d, seconds, a = music(), at = () => {}) {
  const seen = []; d.onChange = (s) => seen.push([t, s]); let t = 0;
  for (let i = 1; i <= seconds * 60; i++) { t = i / 60; a.gridBeats = Math.floor(t * 2); at(t, a); d.update(1 / 60, a); }
  return seen;
}

test('every scene uses real shapes, has a unique id, and keeps its numbers sane', () => {
  assert.strictEqual(new Set(Scenes.list.map((s) => s.id)).size, Scenes.list.length);
  for (const s of Scenes.list) {
    for (const l of s.layers) assert.ok(SHADERS.names.includes(l.emit), `${s.name}: ${l.emit}`);
    for (const k of Scenes.NUM_KEYS) assert.ok(Number.isFinite(s[k]), `${s.name}.${k}`);
    assert.ok(s.decay > 0.9 && s.decay < 0.97, s.name);
  }
  for (const n of SHADERS.names) assert.ok(Scenes.list.some((s) => s.layers.some((l) => l.emit === n)), `no scene shows ${n}`);
});

test('back goes to the scene you were actually on, then forward again', () => {
  const d = new Director(settings({ auto: false }), rng(3)), a = d.scene; d.next(); const b = d.scene; d.next(); const c = d.scene;
  d.back(); assert.strictEqual(d.scene, b); d.back(); assert.strictEqual(d.scene, a); d.back(); assert.strictEqual(d.scene, a);
  d.next(); assert.strictEqual(d.scene, b); d.next(); assert.strictEqual(d.scene, c);
});

test('the journey moves on by itself, on the first beat of a bar, without quick repeats', () => {
  const seen = play(new Director(settings(), rng(5)), 300);
  assert.ok(seen.length >= 8 && seen.length <= 17, `${seen.length} changes in 5 minutes`);
  for (const [t] of seen) assert.ok((t % 2) < 0.02 || (t % 2) > 1.98, `changed mid-bar at ${t}`);
  for (let i = 4; i < seen.length; i++) assert.ok(!seen.slice(i - 4, i).some((x) => x[1] === seen[i][1]), 'came straight back');
});

test('the drop and a new song change the scene at once; auto off means off', () => {
  const hit = (t, a) => { if (t >= 10) a.dropCount = 1; if (t >= 16) a.songCount = 1; };
  const seen = play(new Director(settings({ pace: 'slow' }), rng(8)), 20, music(), hit);
  assert.deepStrictEqual(seen.map(([t]) => Math.round(t * 10) / 10), [10, 16]);
  assert.strictEqual(play(new Director(settings({ auto: false }), rng(8)), 120, music(), hit).length, 0);
});

test('hidden scenes stay hidden, favourites-only plays only favourites', () => {
  const skips = Scenes.list.slice(0, 20).map((s) => s.id), favs = Scenes.list.slice(21, 25).map((s) => s.id);
  for (const [, s] of play(new Director(settings({ skips, pace: 'fast' }), rng(4)), 400)) assert.ok(!skips.includes(s.id));
  const seen = play(new Director(settings({ favs, onlyFavs: true, pace: 'fast' }), rng(4)), 400);
  assert.deepStrictEqual([...new Set(seen.map(([, s]) => s.id))].sort(), [...favs].sort());
});

test('even with everything hidden, or a single favourite, it keeps going', () => {
  const d = new Director(settings({ skips: Scenes.list.map((s) => s.id) }), rng(2)); for (let i = 0; i < 20; i++) d.next(); assert.ok(d.scene);
  const one = new Director(settings({ favs: [Scenes.list[3].id], onlyFavs: true }), rng(2)); for (let i = 0; i < 5; i++) one.next(); assert.strictEqual(one.scene, Scenes.list[3]);
});

test('mashing next never piles up layers or makes a shape jump', () => {
  const d = new Director(settings({ auto: false }), rng(6)), a = music(); let last = new Map(d.layers.map((l) => [l, l.w]));
  for (let i = 0; i < 1200; i++) {
    if (i % 7 === 0 && i < 600) d.next(); d.update(1 / 60, a);
    assert.ok(d.layers.length <= 5, `${d.layers.length} layers`);
    const now = new Map(d.layers.map((l) => [l, l.w])); for (const [l, w] of now) assert.ok(Math.abs(w - (last.has(l) ? last.get(l) : 0)) < 0.1, 'a layer popped');
    for (const [l, w] of last) if (!now.has(l)) assert.ok(w < 0.25, `a layer vanished at ${w}`);
    last = now;
  }
  assert.strictEqual(d.layers.length, d.scene.layers.length);
  for (const k of Scenes.NUM_KEYS) assert.ok(Math.abs(d.params[k] - d.scene[k]) < 1e-9);
});

test('surprise trips are always valid, and survive being saved and loaded', () => {
  const r = rng(9);
  for (let i = 0; i < 500; i++) {
    const s = Scenes.surprise(r), back = Scenes.sanitize(JSON.parse(JSON.stringify(s)));
    assert.deepStrictEqual(JSON.parse(JSON.stringify(back)), JSON.parse(JSON.stringify(s)));
  }
});

test('damaged saved scenes are dropped or repaired, never crash', () => {
  for (const bad of [null, 5, 'x', {}, { id: 'a', name: 'b' }, { id: 'a', name: 'b', layers: [{ emit: 'nope' }] }, { id: 1, name: 'b', layers: [] }]) assert.strictEqual(Scenes.sanitize(bad), null);
  const fixed = Scenes.sanitize({ id: 'a', name: 'b', layers: [{ emit: 'halo', kaleido: 1e9, w: 'x' }], decay: 5, zoom: 'big' });
  assert.ok(fixed.decay <= 0.97 && fixed.layers[0].kaleido <= 16 && Number.isFinite(fixed.zoom));
});
