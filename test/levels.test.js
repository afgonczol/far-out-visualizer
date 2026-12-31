const test = require('node:test'), assert = require('node:assert');
const { loadEngine, makeTrack, run } = require('./harness');
const Engine = loadEngine();

test('locks on to the tempo', () => {
  for (const bpm of [84, 118, 128, 174]) {
    const e = run(Engine, makeTrack({ bpm, seconds: 11 }), 60);
    assert.ok(Math.abs(e.bpm - bpm) < 1.5, `${bpm} bpm read as ${e.bpm}`);
    assert.ok(e.tempoConf > 0.4, `confidence ${e.tempoConf}`);
  }
});

test('a pause reads as silence, and the next song is noticed', () => {
  let quiet = 1;
  const e = run(Engine, makeTrack({ bpm: 120, seconds: 14, silent: (t) => t > 5 && t < 10 }), 60, (x, t) => { if (t > 9.5 && t < 10) quiet = Math.min(quiet, x.presence); });
  assert.ok(quiet < 0.05, `presence during the pause: ${quiet}`);
  assert.ok(e.presence > 0.9);
  assert.strictEqual(e.songCount, 1);
});

test('silence makes no beats and is not "heard"', () => {
  const e = run(Engine, new Float32Array(48000 * 4), 60);
  assert.strictEqual(e.beatCount, 0); assert.strictEqual(e.heard, false); assert.ok(e.silentTime > 3.5);
});

test('sensitivity actually makes the picture livelier', () => {
  class Hot extends Engine { constructor() { super(); this.sensitivity = 1.8; } }
  const avg = (E) => { let s = 0, n = 0; run(E, makeTrack({ bpm: 120, seconds: 6 }), 60, (e, t) => { if (t > 2) { s += e.energy; n++; } }); return s / n; };
  assert.ok(avg(Hot) > avg(Engine) * 1.1);
});
