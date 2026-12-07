export const ENV_RATE = 100; // envelope values per second

// RMS envelope, normalised so loud parts reach ~1. Returns Float32Array.
export function envelope(buffer, rate = ENV_RATE) {
  const sr = buffer.sampleRate, hop = Math.floor(sr / rate);
  const n = Math.ceil(buffer.length / hop), out = new Float32Array(n);
  const chans = []; for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
  for (let i = 0; i < n; i++) {
    let s = 0, cnt = 0; const a = i * hop, b = Math.min(buffer.length, a + hop);
    for (const d of chans) for (let j = a; j < b; j += 2) { s += d[j] * d[j]; cnt++; }
    out[i] = cnt ? Math.sqrt(s / cnt) : 0;
  }
  // normalise against 98th percentile so one spike doesn't flatten everything
  const sorted = Float32Array.from(out).sort();
  const ref = sorted[Math.floor(sorted.length * 0.98)] || 1e-9;
  for (let i = 0; i < n; i++) out[i] = Math.min(1, Math.pow(out[i] / ref, 0.7));
  out.ref = ref; // how loud the part really is (near 0 = basically silent)
  return out;
}

// Find the stretches where a stem is actually playing.
export function detectClips(env, { rate = ENV_RATE, threshold = 0.1, minGap = 1.0, minLen = 0.25 } = {}) {
  // smooth with ~100ms window
  const w = Math.max(1, Math.round(rate * 0.1)), sm = new Float32Array(env.length);
  let acc = 0;
  for (let i = 0; i < env.length; i++) { acc += env[i]; if (i >= w) acc -= env[i - w]; sm[i] = acc / Math.min(i + 1, w); }
  const raw = []; let st = -1;
  for (let i = 0; i <= sm.length; i++) {
    const on = i < sm.length && sm[i] > threshold;
    if (on && st < 0) st = i;
    if (!on && st >= 0) { raw.push({ start: st / rate, end: i / rate }); st = -1; }
  }
  const merged = [];
  for (const c of raw) {
    const last = merged[merged.length - 1];
    if (last && c.start - last.end <= minGap) last.end = c.end; else merged.push({ ...c });
  }
  return merged.filter(c => c.end - c.start >= minLen).map(c => ({ start: Math.max(0, c.start - 0.05), end: c.end }));
}

// Mix-level envelope for the footer waveform: max across lanes.
export function mixEnvelope(envs) {
  const n = Math.max(0, ...envs.map(e => e.length)), out = new Float32Array(n);
  for (const e of envs) for (let i = 0; i < e.length; i++) out[i] = Math.max(out[i], e[i]);
  return out;
}
