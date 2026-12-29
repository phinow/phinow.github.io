import assert from 'node:assert/strict';
import { makeFFT, cleanWindow, makeCleaner, STEP, VOCAL_MODELS } from '../src/vocals.js';

// The FFT against the definition, on a small size.
const n = 48, x = Array.from({ length: n }, (_, i) => Math.sin(i * i)), y = x.map((v, i) => Math.cos(3 * i + v));
const re = Float64Array.from(x), im = Float64Array.from(y);
makeFFT(n)(re, im);
for (let k = 0; k < n; k++) {
  let a = 0, b = 0;
  for (let i = 0; i < n; i++) {
    const c = Math.cos(2 * Math.PI * i * k / n), s = -Math.sin(2 * Math.PI * i * k / n);
    a += x[i] * c - y[i] * s; b += x[i] * s + y[i] * c;
  }
  assert.ok(Math.abs(a - re[k]) < 1e-9 && Math.abs(b - im[k]) < 1e-9, 'bin ' + k);
}

// Stand-in networks: one returns its input, one hears no voice. Both must give the piano back
// unchanged (within 0.001, from the empty lowest and highest bins) across window joins and at the end of a recording that stops inside a window.
const audio = new Float32Array(Math.floor(STEP * 1.6));
for (let i = 0; i < audio.length; i++) audio[i] = 0.4 * Math.sin(i * 0.06) + 0.2 * Math.sin(i * 0.31 + 1);
async function clean(model, run) {
  const out = new Float32Array(audio.length);
  for (let w = 0; w < 2; w++) await cleanWindow(audio, out, w, model, run);
  return out;
}
const worst = (a, b) => a.reduce((m, v, i) => (i > 6000 && i < a.length - 6000 ? Math.max(m, Math.abs(v - b[i])) : m), 0);
const same = await clean({ ...VOCAL_MODELS.best, gain: 1 }, async input => input);
assert.ok(worst(same, audio) < 1e-3, 'round trip ' + worst(same, audio));
const quiet = await clean(VOCAL_MODELS.light, async input => new Float32Array(input.length));
assert.deepEqual(quiet, audio);
// A network that says everything is voice leaves nothing for the piano.
const none = await clean({ ...VOCAL_MODELS.light, gain: 1 }, async input => input);
assert.ok(worst(none, new Float32Array(audio.length)) < 1e-3);

// A graphics chip that fails or is slow moves to the lighter network; a good one stays.
async function walk(best) {
  const used = [];
  let now = 0;
  const load = async name => ({
    model: VOCAL_MODELS[name],
    run: async input => {
      if (name === 'best' && best === 'fails') throw new Error('out of memory');
      used.push(name);
      now += name === 'best' && best === 'slow' ? 9000 : 500;
      return new Float32Array(input.length);
    },
  });
  const cleaner = await makeCleaner(new Float32Array(STEP * 4), load, 'best', () => {}, () => now);
  const reached = [];
  await cleaner.upTo(6, s => reached.push(s), () => false);
  assert.equal(reached.length, 2); // only as far as asked
  await cleaner.upTo(1e9, s => reached.push(s), () => false);
  assert.equal(reached.length, 4);
  return used.join(' ');
}
assert.equal(await walk('good'), 'best best best best');
assert.equal(await walk('fails'), 'light light light light');
assert.equal(await walk('slow'), 'best best light light');
console.log('Vocal removal, window joins and lighter fallback tests passed');
