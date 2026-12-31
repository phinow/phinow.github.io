import { melodyNotes } from '../src/melody.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractNotes } from '../src/hft.js';
import { mergeChunk } from '../src/notes.js';
import { detectChords, chordName, noteNamer, midiName, shiftBetween, KEY_CHOICES } from '../src/theory.js';
import { TempoStream } from '../src/tempo.js';

// Transposition must preserve the requested destination and the octave boundary.
for (const from of KEY_CHOICES) for (const to of KEY_CHOICES) {
  for (const dir of ['nearest', 'up', 'down']) {
    const shift = shiftBetween(from.pc, to.pc, dir);
    assert.equal((from.pc + shift + 12) % 12, to.pc);
    assert.ok(dir === 'nearest' ? Math.abs(shift) <= 6 : dir === 'up' ? shift >= 0 : shift <= 0);
  }
}
const nm = noteNamer('Db', 'major');
assert.equal(midiName(62 - 2, nm), 'C4');
assert.equal(midiName(61 - 2, nm), 'B3');
const demo = JSON.parse(readFileSync(new URL('../data/demo_notes.json', import.meta.url)))
  .map(([t, d, p, a]) => ({ t, d, p, a }));
assert.equal(chordName(detectChords(demo, 12)[0], -2, nm), 'Dbmaj9');
assert.equal(detectChords([{ t: 0, d: 2, p: 69, a: 1 }], 2)[0].root, null);

// Tied model scores represent a single attack. Real repeated attacks stay separate.
const nF = 50, row = i => i * 88 + 40;
const [on, off, mpe, vel] = Array.from({ length: 4 }, () => new Float32Array(nF * 88));
mpe.fill(1);
vel.fill(90);
for (const i of [4, 5, 6, 25]) on[row(i)] = 0.9;
off[row(17)] = 0.9;
const ns = extractNotes(on, off, mpe, vel, nF);
assert.deepEqual(ns.map(n => n.p), [61, 61]);
assert.ok(Math.abs(ns[0].t - 0.08) < 1e-6);
assert.ok(Math.abs(ns[0].d - 0.192) < 1e-6);

// The same onset may land either side of a chunk boundary on different passes.
const note = (t, p) => ({ t, p, d: 0.6, a: 0.7 });
const out = [];
mergeChunk(out, [note(11.99, 61), note(12.01, 65)], 0, 0, 12, 14);
mergeChunk(out, [note(0.98, 65), note(1.01, 61), note(1.2, 61), note(2.9, 70)], 11, 12, 14, 14);
assert.deepEqual(out.map(n => n.p), [65, 61, 61, 70]);
assert.equal(out.at(-1).t + out.at(-1).d, 14);
assert.equal(out[1].t + out[1].d, out[2].t);

// The existing WAV test uses a 440 Hz calibration signal. Check the measured
// pitch and sample count, including reads spanning multiple output buffers.
const sr = 24000;
const signal = Float32Array.from({length: sr}, (_, i) => Math.sin(2 * Math.PI * 440 * i / sr));
for (const speed of [0.25, 0.5, 0.75, 1]) for (const semis of [-2, 0, 7]) {
  const pitch = 2 ** (semis / 12);
  const stream = new TempoStream(signal, sr, 0, speed, pitch);
  let count = 0, crosses = 0, last = 0;
  while (stream.offset < stream.total) {
    const chunk = stream.read(8);
    for (const sample of chunk) {
      if (sample > 0 && last <= 0) crosses++;
      last = sample;
      count++;
    }
  }
  assert.equal(count, Math.round(sr * pitch / speed));
  assert.ok(Math.abs(crosses * sr / count - 440) < 5);
}
console.log('Pitch, duration, note extraction, chord spelling and boundary tests passed');

// Melody is a non-destructive single voice, even for slightly staggered
// chords, left-hand punctuation, repeated keys and legato transitions.
const group = [
  note(0, 45), note(0.02, 69), note(0.04, 61), note(0.24, 38),
  note(0.56, 67), note(0.88, 67), note(1.65, 55)
];
const original = JSON.stringify(group);
const line = melodyNotes(group);
assert.deepEqual(line.map(n => n.p), [69, 67, 67, 55]);
assert.deepEqual(line.map(n => n.t), [0.02, 0.56, 0.88, 1.65]);
assert.ok(line.every((n, i) => n.d > 0 && (!i || line[i-1].t + line[i-1].d <= n.t + 1e-6)));
assert.equal(JSON.stringify(group), original);
assert.deepEqual(melodyNotes([]), []);
assert.equal(melodyNotes([note(0, 61), note(0.04, 61)]).length, 2);
// A single low accompaniment attack during a brief rest is not a melody
// jump. Preserve the duration of the preceding note and the silence.
const gap = melodyNotes([note(0, 76), note(0.6, 43), note(0.84, 74)]);
assert.deepEqual(gap.map(n => n.p), [76, 74]);
assert.equal(gap[0].d, 0.6);
console.log('Single-note melody and source preservation tests passed');
