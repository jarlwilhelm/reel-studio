// Which splitter model the app uses and how to fetch it (shared by the page and the split worker).
export const MODEL = {
  key: 'models/htdemucs_6s_seg39.onnx',
  parts: ['models/htdemucs_6s_seg39.onnx.part0', 'models/htdemucs_6s_seg39.onnx.part1', 'models/htdemucs_6s_seg39.onnx.part2'],
  bytes: 132671733,
  segment: 171990, // 3.9 s chunks at 44.1 kHz (half the memory of the 7.8 s default)
  sources: ['drums', 'bass', 'other', 'vocals', 'guitar', 'piano'],
};
export const MODEL_MB = Math.round(MODEL.bytes / 1e6);
export const CACHE = 'reel-studio-models';
const abs = (p) => new URL(p, self.location.href.replace(/[^/]*$/, '')).href;

export async function modelIsDownloaded() {
  try { return !!(await (await caches.open(CACHE)).match(abs(MODEL.key))); } catch { return false; }
}

export async function getModel(onProgress) {
  const cache = await caches.open(CACHE);
  const key = abs(MODEL.key);
  const hit = await cache.match(key);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const buf = new Uint8Array(MODEL.bytes); let got = 0;
  for (const p of MODEL.parts) {
    const res = await fetch(abs(p), { cache: 'no-store' });
    if (!res.ok) throw new Error(`Splitter download failed (${res.status}). Check your connection and try again.`);
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      if (got + value.length > buf.length) throw new Error('Splitter download was the wrong size — try again.');
      buf.set(value, got); got += value.length; onProgress?.(got / MODEL.bytes);
    }
  }
  if (got !== MODEL.bytes) throw new Error('Splitter download was incomplete — try again.');
  // drop older model versions, keep this one
  for (const req of await cache.keys()) if (req.url !== key) await cache.delete(req);
  try { await cache.put(key, new Response(buf, { headers: { 'Content-Type': 'application/octet-stream' } })); } catch (e) { console.warn('could not cache model', e); }
  return buf;
}
