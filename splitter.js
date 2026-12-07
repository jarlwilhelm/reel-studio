// On-device stem splitting with HT-Demucs 6-stem (MIT) via onnxruntime-web.
// Model: browser-ready copy of https://huggingface.co/Acapellas/htdemucs-6s-onnx (see models/README.md)
// input "mix" [1,2,N] -> "stems" [1,6,2,N]
const MODEL_KEY = new URL('models/htdemucs_6s_web.onnx', location.href).href;
const MODEL_PARTS = [0, 1, 2].map(i => new URL(`models/htdemucs_6s_web.onnx.part${i}`, location.href).href);
const MODEL_BYTES = 142805775;
export const MODEL_MB = 143;
export const SOURCES = ['drums', 'bass', 'other', 'vocals', 'guitar', 'piano'];
const SR = 44100, N = 343980, OVERLAP = N >> 2, STRIDE = N - OVERLAP;
const CACHE = 'reel-studio-models';

export async function modelIsDownloaded() {
  try { return !!(await (await caches.open(CACHE)).match(MODEL_KEY)); } catch { return false; }
}

async function getModel(onProgress) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(MODEL_KEY);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const buf = new Uint8Array(MODEL_BYTES); let got = 0;
  for (const url of MODEL_PARTS) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`Splitter download failed (${res.status}). Check your connection and try again.`);
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      if (got + value.length > buf.length) throw new Error('Splitter download was the wrong size — try again.');
      buf.set(value, got); got += value.length; onProgress?.(got / MODEL_BYTES, got);
    }
  }
  if (got !== MODEL_BYTES) throw new Error('Splitter download was incomplete — try again.');
  try { await cache.put(MODEL_KEY, new Response(buf, { headers: { 'Content-Type': 'application/octet-stream' } })); } catch (e) { console.warn('could not cache model', e); }
  return buf;
}

let ortP = null, session = null, backend = '';
async function loadOrt() {
  if (!ortP) ortP = import('./vendor/ort/ort.webgpu.bundle.min.mjs').then(ort => {
    ort.env.wasm.wasmPaths = new URL('./vendor/ort/', location.href).href;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
    return ort;
  });
  return ortP;
}
async function makeSession(ort, model, ep) {
  return ort.InferenceSession.create(model, { executionProviders: [ep], graphOptimizationLevel: 'all' });
}

// Resample anything to 44.1 kHz stereo.
async function to44k(buffer, start, len) {
  const s0 = Math.floor(start * buffer.sampleRate), frames = Math.ceil(len * SR);
  const off = new OfflineAudioContext(2, frames, SR);
  const src = off.createBufferSource(); src.buffer = buffer; src.connect(off.destination);
  src.start(0, start, len);
  const out = await off.startRendering();
  return [out.getChannelData(0), out.getChannelData(1)];
}

/**
 * Split `buffer` (AudioBuffer) from `start` for `len` seconds.
 * cb: { stage(text), progress(0..1) }. Returns { name: [Float32Array L, Float32Array R] }, sampleRate 44100.
 */
export async function splitAudio(buffer, start, len, cb = {}, signal) {
  const ort = await loadOrt();
  if (!session) {
    cb.stage?.(`Downloading splitter (${MODEL_MB} MB, one time only)…`);
    const model = await getModel((p) => cb.progress?.(p));
    cb.stage?.('Starting splitter…'); cb.progress?.(0);
    if (navigator.gpu) { try { session = await makeSession(ort, model, 'webgpu'); backend = 'webgpu'; } catch (e) { console.warn('WebGPU unavailable', e); } }
    if (!session) { session = await makeSession(ort, model, 'wasm'); backend = 'wasm'; }
  }
  len = Math.min(len, buffer.duration - start);
  const [L, R] = await to44k(buffer, start, len);
  const total = L.length, chunks = Math.max(1, Math.ceil(total / STRIDE));
  const out = SOURCES.map(() => [new Float32Array(total), new Float32Array(total)]);
  const weight = new Float32Array(total);
  const win = new Float32Array(N).fill(1);
  for (let i = 0; i < OVERLAP; i++) { win[i] = i / OVERLAP; win[N - 1 - i] = i / OVERLAP; }
  const t0 = performance.now();
  for (let c = 0; c < chunks; c++) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const a = c * STRIDE, b = Math.min(a + N, total), n = b - a;
    const mix = new Float32Array(2 * N);
    mix.set(L.subarray(a, b), 0); mix.set(R.subarray(a, b), N);
    let res;
    try {
      res = await session.run({ mix: new ort.Tensor('float32', mix, [1, 2, N]) });
    } catch (e) {
      if (backend !== 'webgpu') throw e;
      console.warn('WebGPU run failed, falling back to CPU', e);
      const model = await getModel(); session = await makeSession(ort, model, 'wasm'); backend = 'wasm';
      res = await session.run({ mix: new ort.Tensor('float32', mix, [1, 2, N]) });
    }
    const st = res.stems.data; // (1,6,2,N)
    for (let s = 0; s < 6; s++) for (let ch = 0; ch < 2; ch++) {
      const dst = out[s][ch], base = (s * 2 + ch) * N;
      for (let i = 0; i < n; i++) dst[a + i] += st[base + i] * win[i];
    }
    for (let i = 0; i < n; i++) weight[a + i] += win[i];
    res.stems.dispose?.();
    const el = (performance.now() - t0) / 1000, per = el / (c + 1), left = per * (chunks - c - 1);
    cb.stage?.(`Splitting… part ${c + 1} of ${chunks} · about ${left < 60 ? Math.ceil(left) + 's' : Math.ceil(left / 60) + ' min'} left (${backend === 'webgpu' ? 'GPU' : 'CPU'})`);
    cb.progress?.((c + 1) / chunks);
    await new Promise(r => setTimeout(r, 0)); // let the screen update
  }
  for (const pair of out) for (const ch of pair) for (let i = 0; i < total; i++) ch[i] /= Math.max(weight[i], 1e-8);
  const result = {}; SOURCES.forEach((s, i) => result[s] = out[i]);
  return { stems: result, sampleRate: SR, backend };
}

// Split "other" into a high (melody) and low (harmony) part with crossover filters.
export async function splitMelody(ctx, buffer, freq = 900) {
  const render = async (type) => {
    const off = new OfflineAudioContext(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
    const src = off.createBufferSource(); src.buffer = buffer;
    let node = src;
    for (let k = 0; k < 2; k++) { const f = off.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = 0.707; node.connect(f); node = f; }
    node.connect(off.destination); src.start(); return off.startRendering();
  };
  return { melody: await render('highpass'), harmony: await render('lowpass') };
}

export function makeBuffer(ctx, [l, r], sr) {
  const b = ctx.createBuffer(2, l.length, sr); b.copyToChannel(l, 0); b.copyToChannel(r, 1); return b;
}

// 16-bit WAV for saving stems between visits.
export function wavBlob(buffer) {
  const ch = buffer.numberOfChannels, len = buffer.length, sr = buffer.sampleRate;
  const data = new DataView(new ArrayBuffer(44 + len * ch * 2));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) data.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); data.setUint32(4, 36 + len * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, ch, true); data.setUint32(24, sr, true);
  data.setUint32(28, sr * ch * 2, true); data.setUint16(32, ch * 2, true); data.setUint16(34, 16, true);
  w(36, 'data'); data.setUint32(40, len * ch * 2, true);
  const chans = []; for (let c = 0; c < ch; c++) chans.push(buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, chans[c][i])); data.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
  return new Blob([data], { type: 'audio/wav' });
}
