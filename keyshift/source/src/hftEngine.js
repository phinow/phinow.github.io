// Loads the two hFT-Transformer graphs (models/hft-freq.onnx, models/hft-time.onnx) and runs one
// 128-frame block. The runtime itself is shared with the vocal remover; see runtime.js.
import { HFT } from './hft.js';
import { fetchBytes, loadRuntime } from './runtime.js';

let state = null;

export async function loadHftEngine(base, onStatus) {
  if (state) return state;
  onStatus && onStatus('Loading the piano model…');
  const { ort, gpu, threads, options } = await loadRuntime(base);
  if (gpu) onStatus && onStatus('Loading the piano model for the graphics chip…');
  const [freqBuf, timeBuf] = await Promise.all([
    fetchBytes(new URL('models/hft-freq.onnx', base).href),
    fetchBytes(new URL('models/hft-time.onnx', base).href),
  ]);
  const freq = await ort.InferenceSession.create(new Uint8Array(freqBuf), gpu ? { ...options, preferredOutputLocation: { h: 'gpu-buffer' } } : options);
  const time = await ort.InferenceSession.create(new Uint8Array(timeBuf), options);
  state = { ort, freq, time, gpu, threads };
  return state;
}

export function engineInfo() {
  if (!state) return null;
  return { gpu: state.gpu, threads: state.threads };
}

// spec: Float32Array [1, 256, T] from blockInput(). Returns 128x88 frame outputs.
export async function runBlock(spec, T) {
  const { ort, freq, time } = state;
  const x = new ort.Tensor('float32', spec, [1, HFT.NMEL, T]);
  const { h } = await freq.run({ spec: x });
  const out = await time.run({ h });
  if (typeof h.dispose === 'function') h.dispose();
  return { onset: out.onset.data, offset: out.offset.data, mpe: out.mpe.data, velocity: out.velocity.data };
}
