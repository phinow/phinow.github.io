import assert from 'node:assert/strict';
import { decodeQuick } from '../src/quickNotes.js';
import { timeAt } from '../src/engine.js';
import { extractNotes, HFT_SENSITIVITY } from '../src/hft.js';
import { mergeChunk } from '../src/notes.js';

// Regression tests use probability matrices, with no audio or model downloads.
function fixture() {
  const matrix = () => Array.from({ length: 180 }, () => new Float32Array(88));
  const frames = matrix(), onsets = matrix();
  return {
    strike(pitch, at, len, onset = .91, sustain = .78) {
      const key = pitch - 21;
      onsets[at][key] = onset;
      onsets[at + 1][key] = onset;
      for (let i = at; i < at + len; i++) frames[i][key] = sustain;
    },
    read(level = 'normal') { return decodeQuick(frames, onsets, level, timeAt); },
  };
}
const pitches = data => data.read().map(n => n.p);
const keys = fixture();
assert.deepEqual(pitches(keys), []);
for (const p of [60, 61, 63, 69]) keys.strike(p, 0, 7);
keys.strike(69, 12, 6);
keys.strike(69, 28, 2);
keys.strike(108, 174, 6);
assert.deepEqual(pitches(keys), [60, 61, 63, 69, 69, 108]);
assert.equal(keys.read()[0].t, 0);
assert.equal(timeAt(142), 36164 / 22050);
assert.ok(timeAt(141) < timeAt(142));
const balance = fixture();
balance.strike(48, 10, 30);
balance.strike(60, 10, 30, .63, .34);
balance.strike(63, 11, 25, .52, .47);
balance.strike(72, 10, 30, .79, .61);
assert.deepEqual(pitches(balance), [48, 72, 63]);
assert.deepEqual(balance.read('high').map(n => n.p), [48, 60, 72, 63]);
const held = [{ t: 8, d: 4.9, p: 63, a: .8 }];
mergeChunk(held, [{ t: .01, d: 4, p: 63, a: .6 }], 11, 12, 24, 24);
assert.equal(held.length, 1);
assert.ok(Math.abs(held[0].d - 7.01) < 1e-6);

const n = 24;
const [on, off, mpe, vel] = Array.from({ length: 4 }, () => new Float32Array(n * 88));
const at = (f, p) => f * 88 + p - 21;
for (const p of [60, 63, 69]) {
  on[at(2, p)] = .42;
  vel[at(2, p)] = 55;
}
for (let i = 2; i < 18; i++) {
  mpe[at(i, 60)] = .91;
  mpe[at(i, 63)] = .93;
}
mpe[at(6, 60)] = .1;
on[at(2, 63)] = .8;
on[at(3, 63)] = .58;
vel[at(2, 63)] = 0;
vel[at(3, 63)] = 75;
const piano = extractNotes(on, off, mpe, vel, n, HFT_SENSITIVITY.normal);
assert.deepEqual(piano.map(v => v.p), [60, 63]);
assert.ok(piano[0].d > .2);
assert.equal(piano[1].a, 75 / 127);
// The recording opens mid-note with no velocity or reliable attack.
const heldMpe = new Float32Array(n * 88), empty = new Float32Array(n * 88);
for (let i = 4; i < 19; i++) heldMpe[at(i, 63)] = .98;
for (let i = 4; i < 7; i++) heldMpe[at(i, 72)] = .98;
const clipped = extractNotes(empty, empty, heldMpe, empty, n, HFT_SENSITIVITY.normal);
assert.deepEqual(clipped.map(note => note.p), [63]);
assert.equal(clipped[0].t, .064);
assert.equal(extractNotes(empty, empty, heldMpe, empty, n, HFT_SENSITIVITY.low).length, 0);
console.log('Short, simultaneous, sustained, repeated and quiet key tests passed');
