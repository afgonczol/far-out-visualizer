const test = require('node:test'), assert = require('node:assert');
const { loadEngine, makeTrack, makeSong, run, listen } = require('./harness');
const Engine = loadEngine();

test('the drop fires once, when the kick returns after a breakdown', () => {
  const at = [];
  let n = 0;
  run(Engine, makeTrack({ bpm: 120, seconds: 22, kick: (t) => t < 8 || t >= 14 }), 60, (e, t) => { if (e.dropCount > n) { n = e.dropCount; at.push(t); } });
  assert.strictEqual(at.length, 1, `drops at ${at}`);
  assert.ok(at[0] >= 14 && at[0] < 14.2, `drop at ${at[0]}`);
});

test('a steady beat never counts as a drop', () => {
  assert.strictEqual(run(Engine, makeTrack({ bpm: 128, seconds: 15 }), 60).dropCount, 0);
});

test('hears the drop through a pad, an arpeggio and a snare build', () => {
  const song = makeSong({ bars: 'ggggccbgg' }), want = song.kicks.find((k) => k > 7 * 16 * 60 / 118 / 4);
  const r = listen(Engine, song);
  assert.strictEqual(r.dropAt.length, 1, `drops at ${r.dropAt}`);
  assert.ok(Math.abs(r.dropAt[0] - want) < 0.1, `drop at ${r.dropAt[0]}, expected ${want}`);
});
