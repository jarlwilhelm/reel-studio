// Runs the splitter off the main thread. The page closes this worker after each split,
// which gives all of the AI engine's memory back to the phone.
import * as ort from './vendor/ort/ort.webgpu.bundle.min.mjs';
import { MODEL, MODEL_MB, getModel } from './model.js';

const post = (m, t) => self.postMessage(m, t || []);
self.onmessage = async (e) => {
  const { L, R, gpu } = e.data;
  try {
    ort.env.wasm.wasmPaths = new URL('./vendor/ort/', self.location.href).href;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? 2 : 1; // more threads = more memory
    post({ type: 'stage', text: `Getting splitter ready (first time downloads ${MODEL_MB} MB)…`, step: 'download' });
    let model = await getModel((p) => post({ type: 'progress', value: p }));
    post({ type: 'stage', text: 'Starting splitter…', step: 'load' }); post({ type: 'progress', value: 0 });
    const opts = { graphOptimizationLevel: 'disabled', enableCpuMemArena: false, enableMemPattern: false };
    let session = null, backend = 'cpu';
    if (gpu && self.navigator.gpu) {
      try { session = await ort.InferenceSession.create(model, { ...opts, executionProviders: ['webgpu'] }); backend = 'gpu'; }
      catch (err) { post({ type: 'log', text: 'Graphics chip not usable, using CPU: ' + err.message }); }
    }
    if (!session) session = await ort.InferenceSession.create(model, { ...opts, executionProviders: ['wasm'] });
    model = null;

    const N = MODEL.segment, OV = N >> 2, STRIDE = N - OV, total = L.length;
    const chunks = Math.max(1, Math.ceil(total / STRIDE));
    const out = MODEL.sources.map(() => [new Float32Array(total), new Float32Array(total)]);
    const weight = new Float32Array(total), win = new Float32Array(N).fill(1);
    for (let i = 0; i < OV; i++) { win[i] = i / OV; win[N - 1 - i] = i / OV; }
    const mix = new Float32Array(2 * N), t0 = performance.now();
    for (let c = 0; c < chunks; c++) {
      const a = c * STRIDE, b = Math.min(a + N, total), n = b - a;
      mix.fill(0); mix.set(L.subarray(a, b), 0); mix.set(R.subarray(a, b), N);
      post({ type: 'stage', step: `chunk ${c + 1}/${chunks} (${backend})` , quiet: true });
      const res = await session.run({ mix: new ort.Tensor('float32', mix, [1, 2, N]) });
      const st = res.stems.data;
      for (let s = 0; s < MODEL.sources.length; s++) for (let ch = 0; ch < 2; ch++) {
        const dst = out[s][ch], base = (s * 2 + ch) * N;
        for (let i = 0; i < n; i++) dst[a + i] += st[base + i] * win[i];
      }
      for (let i = 0; i < n; i++) weight[a + i] += win[i];
      res.stems.dispose?.();
      const per = (performance.now() - t0) / 1000 / (c + 1), left = per * (chunks - c - 1);
      post({ type: 'stage', text: `Splitting… ${c + 1} of ${chunks} done · about ${left < 60 ? Math.ceil(left) + ' s' : Math.ceil(left / 60) + ' min'} left (${backend === 'gpu' ? 'graphics chip' : 'CPU'})` });
      post({ type: 'progress', value: (c + 1) / chunks });
    }
    await session.release?.();
    for (const pair of out) for (const ch of pair) for (let i = 0; i < total; i++) ch[i] /= Math.max(weight[i], 1e-8);
    const stems = {}; MODEL.sources.forEach((s, i) => stems[s] = out[i]);
    post({ type: 'done', stems, backend }, out.flat().map(a => a.buffer));
  } catch (err) {
    post({ type: 'error', message: err?.message || String(err) });
  }
};
