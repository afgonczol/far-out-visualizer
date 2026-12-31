const test = require('node:test'), assert = require('node:assert');
const { loadEngine, makeSong, listen } = require('./harness');
const Engine = loadEngine();

test('a bass note just ahead of the kick doesn\'t steal its beat', () => {
  for (const bpm of [100, 118, 132]) {
    const r = listen(Engine, makeSong({ bpm, bars: 'ggggg' }));
    assert.ok(r.hit > 0.9, `${bpm} bpm: only ${Math.round(r.hit * 100)}% of kicks heard`);
    assert.ok(r.extra <= 3, `${bpm} bpm: ${r.extra} beats that weren't kicks`);
  }
});
