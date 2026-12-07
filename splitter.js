// On-device stem splitting with HT-Demucs 6-stem (MIT), run in a web worker (split-worker.js).
import { MODEL } from './model.js';
export { modelIsDownloaded, MODEL_MB } from './model.js';
export const SOURCES = MODEL.sources;
const SR = 44100;
const CRUMB = 'reel-studio-split-step';

// Resample anything to 44.1 kHz stereo.
async function to44k(buffer, start, len) {
  const frames = Math.ceil(len * SR);
  const off = new OfflineAudioContext(2, frames, SR);
  const src = off.createBufferSource(); src.buffer = buffer; src.connect(off.destination);
  src.start(0, start, len);
  const out = await off.startRendering();
  return [out.getChannelData(0).slice(), out.getChannelData(1).slice()];
}

// If the last split never finished (e.g. the phone closed the page), say where it stopped.
export function lastSplitProblem() {
  const s = localStorage.getItem(CRUMB); localStorage.removeItem(CRUMB); return s;
}

/**
 * Split `buffer` from `start` for `len` seconds.
 * cb: { stage(text), progress(0..1) }. opts: { gpu }. Returns { stems: {name: [L, R]}, sampleRate, backend }.
 */
export async function splitAudio(buffer, start, len, cb = {}, signal, opts = {}) {
  len = Math.min(len, buffer.duration - start);
  localStorage.setItem(CRUMB, 'preparing audio');
  const [L, R] = await to44k(buffer, start, len);
  const worker = new Worker(new URL('./split-worker.js', import.meta.url), { type: 'module' });
  try {
    return await new Promise((resolve, reject) => {
      const stop = () => { worker.terminate(); reject(new DOMException('Cancelled', 'AbortError')); };
      if (signal) { if (signal.aborted) return stop(); signal.addEventListener('abort', stop, { once: true }); }
      worker.onerror = (e) => reject(new Error(e.message || 'The splitter stopped unexpectedly.'));
      worker.onmessage = ({ data: m }) => {
        if (m.type === 'stage') { if (m.step) localStorage.setItem(CRUMB, m.step); if (!m.quiet) cb.stage?.(m.text); }
        else if (m.type === 'progress') cb.progress?.(m.value);
        else if (m.type === 'log') console.warn(m.text);
        else if (m.type === 'error') reject(new Error(m.message));
        else if (m.type === 'done') resolve({ stems: m.stems, sampleRate: SR, backend: m.backend });
      };
      worker.postMessage({ L, R, gpu: !!opts.gpu }, [L.buffer, R.buffer]);
    });
  } finally {
    worker.terminate(); // frees the AI engine's memory
    localStorage.removeItem(CRUMB);
  }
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
