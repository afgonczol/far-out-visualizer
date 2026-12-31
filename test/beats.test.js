const test = require('node:test'), assert = require('node:assert');
const { loadEngine, makeTrack, run } = require('./harness');
const Engine = loadEngine();

test('finds every kick at any refresh rate, loud or quiet', () => {
  for (const [bpm, gain, fps] of [[120, 0.5, 60], [174, 0.5, 240], [174, 0.5, 30], [90, 0.05, 144]]) {
    const e = run(Engine, makeTrack({ bpm, gain, seconds: 8 }), fps), want = 8 * bpm / 60;
    assert.ok(Math.abs(e.beatCount - want) <= 1.5, `${bpm} bpm at ${fps} fps: ${e.beatCount} beats, expected ~${want}`);
  }
});
