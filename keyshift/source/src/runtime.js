// Loads onnxruntime-web once for every model on the page (vocal removal and piano notes).
// WebGPU when the browser has it; otherwise WebAssembly on the processor (several threads when
// the page is cross-origin isolated, in a worker so the page stays responsive).
//
// Files live next to the page:
//   ort/ort.webgpu.min.mjs, ort/ort.wasm.min.mjs, ort/ort-wasm-simd-threaded[.asyncify].mjs
//   ort/ort-wasm-simd-threaded[.asyncify].wasm.gz   (gzip; unpacked here and handed to the runtime)

let runtime = null;

// onPart(fraction) reports download progress when the server gives a size.
export async function fetchBytes(url, gz, onPart) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('Could not load ' + url.split('/').pop() + ' (' + r.status + ')');
  if (gz) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser is too old to unpack the piano model.');
    return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  const size = Number(r.headers.get('content-length'));
  // A compressed response unpacks to more bytes than its content-length, so skip progress there.
  if (!onPart || !size || !r.body || r.headers.get('content-encoding')) return r.arrayBuffer();
  const reader = r.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onPart(Math.min(1, got / size));
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out.buffer;
}

async function hasWebGPU() {
  try {
    if (!navigator.gpu) return false;
    const adapter = await navigator.gpu.requestAdapter();
    return !!adapter;
  } catch (e) {
    return false;
  }
}

export async function loadRuntime(base) {
  if (runtime) return runtime;
  const gpu = await hasWebGPU();
  const ortDir = new URL('ort/', base).href;
  const ort = await import(ortDir + (gpu ? 'ort.webgpu.min.mjs' : 'ort.wasm.min.mjs'));
  ort.env.wasm.wasmPaths = ortDir;
  ort.env.wasm.wasmBinary = await fetchBytes(ortDir + (gpu ? 'ort-wasm-simd-threaded.asyncify.wasm.gz' : 'ort-wasm-simd-threaded.wasm.gz'), true);
  const cores = navigator.hardwareConcurrency || 4;
  const threads = self.crossOriginIsolated ? Math.max(1, Math.min(8, cores - 1)) : 1;
  ort.env.wasm.numThreads = threads;
  ort.env.wasm.proxy = !gpu;
  ort.env.logLevel = 'error';
  runtime = { ort, gpu, threads, options: { executionProviders: [gpu ? 'webgpu' : 'wasm'], graphOptimizationLevel: 'all' } };
  return runtime;
}
