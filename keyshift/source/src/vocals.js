// Takes singing and talking out of a recording before the notes are written out.
//
// The networks are MDX-Net separators from Ultimate Vocal Remover. Each one sees 256 spectrum
// frames (5.9 s at 44.1 kHz) of a stereo signal as [left re, left im, right re, right im] and
// returns the same layout for the part it was trained to keep. KeyShift works in mono, so both
// channels carry the same sound and the two answers are averaged.
import { fetchBytes, loadRuntime } from './runtime.js';

export const VOCAL_RATE = 44100;
const N = 6144;            // FFT size
const HOP = 1024;
const FRAMES = 256;
const WINDOW = HOP * (FRAMES - 1);
const TRIM = N / 2;        // edges of each window have less context, so they are thrown away
export const STEP = WINDOW - 2 * TRIM; // finished samples per window, 5.78 s

// keeps: 'piano' when the network returns everything but the voice, 'voice' when it returns the
// voice, which is then subtracted. gain is the level correction published with each network.
export const VOCAL_MODELS = {
  best: { file: 'vocals-best.onnx', bins: 3072, gain: 1.022, keeps: 'piano' },   // graphics chip
  light: { file: 'vocals-light.onnx', bins: 2048, gain: 1.035, keeps: 'voice' }, // processor
};

// Forward FFT of N = 3 x 2048 points on separate real and imaginary arrays, in place.
export function makeFFT(n) {
  const m = n / 3;
  if (!Number.isInteger(m) || (m & (m - 1))) throw new Error('FFT size must be 3 times a power of two');
  const rev = new Uint32Array(m);
  const bits = Math.log2(m);
  for (let i = 0; i < m; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
    rev[i] = r;
  }
  const cos = new Float64Array(n), sin = new Float64Array(n);
  for (let i = 0; i < n; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = -Math.sin(2 * Math.PI * i / n); }
  const pr = [0, 1, 2].map(() => new Float64Array(m)), pi = [0, 1, 2].map(() => new Float64Array(m));
  const H = Math.sqrt(3) / 2;

  function radix2(re, im) {
    for (let len = 2; len <= m; len <<= 1) {
      const half = len >> 1, step = n / len;
      for (let k = 0; k < half; k++) {
        const c = cos[k * step], s = sin[k * step];
        for (let i = k; i < m; i += len) {
          const j = i + half;
          const xr = re[j] * c - im[j] * s, xi = re[j] * s + im[j] * c;
          re[j] = re[i] - xr; im[j] = im[i] - xi;
          re[i] += xr; im[i] += xi;
        }
      }
    }
  }

  return function fft(re, im) {
    for (let p = 0; p < 3; p++) {
      for (let i = 0; i < m; i++) { const at = 3 * rev[i] + p; pr[p][i] = re[at]; pi[p][i] = im[at]; }
      radix2(pr[p], pi[p]);
    }
    for (let k = 0; k < m; k++) {
      const c1 = cos[k], s1 = sin[k], c2 = cos[2 * k], s2 = sin[2 * k];
      const ar = pr[0][k], ai = pi[0][k];
      const br = pr[1][k] * c1 - pi[1][k] * s1, bi = pr[1][k] * s1 + pi[1][k] * c1;
      const dr = pr[2][k] * c2 - pi[2][k] * s2, di = pr[2][k] * s2 + pi[2][k] * c2;
      const sr = br + dr, si = bi + di;
      const xr = ar - sr / 2, xi = ai - si / 2;
      const yr = H * (bi - di), yi = -H * (br - dr);
      re[k] = ar + sr; im[k] = ai + si;
      re[k + m] = xr + yr; im[k + m] = xi + yi;
      re[k + 2 * m] = xr - yr; im[k + 2 * m] = xi - yi;
    }
  };
}

const fft = makeFFT(N);
const hann = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
const re = new Float64Array(N), im = new Float64Array(N);

// One window of sound to the network's input. Real frames go through the FFT two at a time.
function toSpectrum(audio, start, bins) {
  const plane = bins * FRAMES;
  const x = new Float32Array(4 * plane);
  const put = (i, k) => {
    const j = start + i;
    return i >= 0 && i < WINDOW && j >= 0 && j < audio.length ? audio[j] * hann[k] : 0;
  };
  for (let t = 0; t < FRAMES; t += 2) {
    const a = t * HOP - N / 2, b = a + HOP;
    for (let k = 0; k < N; k++) { re[k] = put(a + k, k); im[k] = put(b + k, k); }
    fft(re, im);
    for (let f = 3; f < bins; f++) { // the networks were trained with the three lowest bins empty
      const g = N - f, at = f * FRAMES + t;
      x[at] = (re[f] + re[g]) / 2; x[plane + at] = (im[f] - im[g]) / 2;
      x[at + 1] = (im[f] + im[g]) / 2; x[plane + at + 1] = (re[g] - re[f]) / 2;
    }
  }
  x.copyWithin(2 * plane, 0, 2 * plane);
  return x;
}

// The network's answer back to sound: STEP samples, edges already trimmed.
function toSound(y, bins) {
  const plane = bins * FRAMES;
  const out = new Float64Array(STEP), weight = new Float64Array(STEP);
  for (let t = 0; t < FRAMES; t += 2) {
    re.fill(0); im.fill(0);
    for (let f = 0; f < bins; f++) {
      const p = f * FRAMES + t;
      const ar = (y[p] + y[2 * plane + p]) / 2, ai = f ? (y[plane + p] + y[3 * plane + p]) / 2 : 0;
      const br = (y[p + 1] + y[2 * plane + p + 1]) / 2, bi = f ? (y[plane + p + 1] + y[3 * plane + p + 1]) / 2 : 0;
      // Both frames in one inverse transform, done as a forward transform of the conjugate.
      re[f] = ar - bi; im[f] = -(ai + br);
      if (f) { re[N - f] = ar + bi; im[N - f] = ai - br; }
    }
    fft(re, im);
    const a = t * HOP - N / 2 - TRIM, b = a + HOP;
    for (let k = 0; k < N; k++) {
      const w = hann[k], i = a + k, j = b + k;
      if (i >= 0 && i < STEP) { out[i] += re[k] * w / N; weight[i] += w * w; }
      if (j >= 0 && j < STEP) { out[j] -= im[k] * w / N; weight[j] += w * w; }
    }
  }
  for (let i = 0; i < STEP; i++) out[i] /= weight[i] || 1;
  return out;
}

// run(input, bins) -> the network's output. Writes the piano for window `index` into `out`.
export async function cleanWindow(audio, out, index, model, run) {
  const from = index * STEP;
  const part = toSound(await run(toSpectrum(audio, from - TRIM, model.bins), model.bins), model.bins);
  const len = Math.min(STEP, audio.length - from);
  for (let i = 0; i < len; i++) {
    const kept = part[i] * model.gain;
    out[from + i] = model.keeps === 'piano' ? kept : audio[from + i] - kept;
  }
}

const loaded = {};

async function loadVocalModel(base, onStatus, name) {
  const model = VOCAL_MODELS[name];
  if (loaded[name]) return loaded[name];
  const { ort, options } = await loadRuntime(base);
  const bytes = await fetchBytes(new URL('models/' + model.file, base).href, false,
    p => onStatus('Loading the vocal remover… ' + Math.round(p * 100) + '%'));
  const session = await ort.InferenceSession.create(new Uint8Array(bytes), options);
  const run = async (x, bins) => {
    const r = await session.run({ input: new ort.Tensor('float32', x, [1, 4, bins, FRAMES]) });
    return r.output.data;
  };
  loaded[name] = { model, run };
  return loaded[name];
}

// Cleans a recording from the start, window by window, only as far as it has been asked for, so
// the first notes appear long before a long recording is finished. audio must be at VOCAL_RATE.
export async function openCleaner(audio, base, onStatus) {
  onStatus('Loading the vocal remover…');
  const { gpu } = await loadRuntime(base);
  const load = name => loadVocalModel(base, onStatus, name);
  return makeCleaner(audio, load, gpu ? 'best' : 'light', () => onStatus('Removing singing and talking…'));
}

// load(name) -> { model, run }. A graphics chip that cannot hold the larger network, or runs it
// slower than the recording plays, carries on with the lighter one.
export async function makeCleaner(audio, load, name, onReady, clock = () => performance.now()) {
  let net;
  const useLight = async () => { name = 'light'; net = await load(name); };
  try { net = await load(name); } catch (e) {
    if (name === 'light') throw e;
    await useLight();
  }
  onReady();
  const windows = Math.ceil(audio.length / STEP);
  const slow = STEP / VOCAL_RATE * 1000;
  let done = 0;
  return {
    audio: new Float32Array(audio.length),
    sr: VOCAL_RATE,
    async upTo(seconds, onWindow, stopped) {
      while (done < windows && done * STEP < seconds * VOCAL_RATE) {
        if (stopped()) return;
        const t0 = clock();
        try {
          await cleanWindow(audio, this.audio, done, net.model, net.run);
        } catch (e) {
          if (name === 'light') throw e;
          await useLight();
          continue;
        }
        // The first window also compiles the network, so it does not count as slow.
        if (name === 'best' && done > 0 && clock() - t0 > slow) await useLight().catch(() => { name = 'best'; });
        done++;
        onWindow(Math.min(audio.length, done * STEP) / VOCAL_RATE);
        await new Promise(r => setTimeout(r, 0));
      }
    },
  };
}
