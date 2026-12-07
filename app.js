import { render, buildCallouts, W, H } from './render.js';
import { envelope, detectClips, mixEnvelope, ENV_RATE } from './analysis.js';
import * as db from './store.js';
import { splitAudio, splitMelody, makeBuffer, wavBlob, modelIsDownloaded, MODEL_MB, lastSplitProblem } from './splitter.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#view'), ctx = canvas.getContext('2d');

// ---------------- state ----------------
const DEFAULTS = {
  brand: { channel: 'Your Channel', handle: '@yourname', title: 'MY REMIX', subtitle: '', accent: '#ff3b6b', playhead: '#7dff6b',
    bg: '#1b1e27', laneBg: '#3b4152', footerBg: '#000000', font: 'pixel' },
  layout: { headerH: 560, footerH: 300, headerMode: 'top', headerFit: 'cover', focusY: 0.5, bgOpacity: 0.35, labelW: 290, pps: 260,
    playheadPos: 0.4, showCallouts: true, calloutMode: 'every', calloutDur: 1.6, threshold: 0.1, minGap: 1.0, showWaveform: true, showTitle: true },
  lanes: [], offset: 0, videoOffset: 0, videoLoop: true, videoSound: false, videoVolume: 1, range: { start: 0, len: 60 }, fps: '30',
  split: { start: 0, end: 60, melody: true, melodyFreq: 900, gpu: false },
  defaults: {},
};
let P = structuredClone(DEFAULTS);
const media = { header: null, logo: null, peaks: null, peaksRate: ENV_RATE, envRate: ENV_RATE };
const buffers = new Map(); // lane id -> AudioBuffer

const PRESETS = [
  { key: 'melody', re: /melod|lead/i, name: 'Melody', icon: '🎺', color: '#ff7a2f', order: 0 },
  { key: 'other', re: /other|harm|inst|accomp/i, name: 'Harmony', icon: '🎻', color: '#5fa33a', order: 1 },
  { key: 'piano', re: /piano|keys|key/i, name: 'Keys', icon: '🎹', color: '#f2cf1d', order: 2 },
  { key: 'guitar', re: /guitar/i, name: 'Guitar', icon: '🎸', color: '#e0442b', order: 3 },
  { key: 'bass', re: /bass/i, name: 'Bass', icon: '🎸', color: '#c9b81a', order: 4 },
  { key: 'drums', re: /drum|perc|kit|beat/i, name: 'Drums', icon: '🥁', color: '#2a3bdc', order: 5 },
  { key: 'vocals', re: /vocal|vox|voice/i, name: 'Vocal Chops / FX', icon: '🎤', color: '#b9b9c6', order: 6, hidden: true },
];
const SPARE = ['#e0442b', '#5fa33a', '#c9b81a', '#f2cf1d', '#2a3bdc', '#9c3ad0', '#00a6bf', '#ff7a2f'];

// ---------------- audio engine ----------------
let actx = null, master = null, recDest = null;
let sources = [], playing = false, startCtx = 0, pausedAt = 0, stopAt = null, onStop = null;
function audio() {
  if (!actx) {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    master = actx.createGain(); master.connect(actx.destination);
    recDest = actx.createMediaStreamDestination(); master.connect(recDest);
  }
  connectVideo();
  if (actx.state === 'suspended') actx.resume();
  return actx;
}
function duration() {
  let d = 0; for (const b of buffers.values()) d = Math.max(d, b.duration);
  if (!d && media.header && media.header.duration && isFinite(media.header.duration)) d = media.header.duration;
  return d || 30;
}
function now() { return playing ? (actx ? actx.currentTime - startCtx : 0) : pausedAt; }
function laneGain(l) { return l.muted ? 0 : l.volume; }
function play(from = pausedAt, until = null) {
  audio(); stopSources(); stopSong();
  const at = actx.currentTime + 0.08;
  for (const l of P.lanes) {
    const b = buffers.get(l.id); if (!b || from >= b.duration) continue;
    const s = actx.createBufferSource(); s.buffer = b;
    const g = actx.createGain(); g.gain.value = laneGain(l);
    s.connect(g); g.connect(master); s.start(at, from);
    l._gain = g; sources.push(s);
  }
  startCtx = at - from; playing = true; stopAt = until;
  syncVideo(true);
  if (media.header?.play) media.header.play().catch(() => {});
  $('#playBtn').textContent = '⏸';
}
function stopSources() { for (const s of sources) { try { s.stop(); } catch {} } sources = []; }
function pause() {
  if (!playing) return;
  pausedAt = Math.min(now(), duration()); playing = false; stopSources();
  if (media.header?.pause) media.header.pause();
  $('#playBtn').textContent = '▶';
  const cb = onStop; onStop = null; if (cb) cb();
}
function seek(t) {
  t = Math.max(0, Math.min(t, duration()));
  if (playing) play(t, stopAt); else { pausedAt = t; syncVideo(true); }
}
// The top video's own sound: routed through the mixer so it can be switched on/off and recorded.
function connectVideo() {
  const v = media.header;
  if (!actx || !v || v.tagName !== 'VIDEO') return;
  if (!v._gain) {
    try { v._src = actx.createMediaElementSource(v); } catch (e) { console.warn(e); return; }
    v._gain = actx.createGain(); v._src.connect(v._gain); v._gain.connect(master);
  }
  v.muted = false; updateVideoGain();
}
function updateVideoGain() { const v = media.header; if (v?._gain) v._gain.gain.value = P.videoSound ? P.videoVolume : 0; }
function videoTarget(t) {
  const v = media.header; if (!v?.duration || !isFinite(v.duration)) return 0;
  const x = t + P.videoOffset; // position in the video
  return P.videoLoop ? x % v.duration : Math.min(x, v.duration - 0.05);
}
function syncVideo(force) {
  const v = media.header; if (!v || !v.duration) return;
  const target = videoTarget(now());
  if (force || Math.abs(v.currentTime - target) > 0.25) { try { v.currentTime = target; } catch {} }
}

// ---------------- stems ----------------
let laneSeq = 1;
// Default name/icon/color for each part; editable in "Default names", used for every new split.
function presetLook(p) { return { ...p, ...(P.defaults?.[p.key] || {}) }; }
function guessLane(fileName, key = null) {
  const base = fileName.replace(/\.[^.]+$/, '');
  const found = key ? PRESETS.find(p => p.key === key) : PRESETS.find(p => p.re.test(base));
  const p = found && presetLook(found);
  const used = new Set(P.lanes.map(l => l.color));
  return {
    id: 'l' + Date.now().toString(36) + (laneSeq++), file: fileName, part: found?.key || null,
    name: p ? p.name : base.replace(/[_-]+/g, ' ').slice(0, 18),
    icon: p ? p.icon : '🎵', color: p ? p.color : (SPARE.find(c => !used.has(c)) || SPARE[P.lanes.length % SPARE.length]),
    visible: !(p?.hidden), muted: !!p?.hidden, callout: true, calloutText: '', volume: 1, order: p ? p.order : 3.5,
  };
}
function laneFromPreset(key, label) { return guessLane(label || key, key); }

function renderDefaults() {
  const box = $('#defaults'); box.innerHTML = '';
  for (const base of PRESETS) {
    const p = presetLook(base);
    const row = document.createElement('div'); row.className = 'row';
    row.innerHTML = `<input type="text" class="icon" style="width:54px;flex:none;text-align:center" value="${escapeHtml(p.icon)}">
      <input type="text" class="name" value="${escapeHtml(p.name)}"><input type="color" class="color" value="${p.color}">`;
    const set = (k, v) => { P.defaults[base.key] = { ...(P.defaults[base.key] || {}), [k]: v }; save(); };
    row.querySelector('.icon').oninput = (e) => set('icon', e.target.value.trim());
    row.querySelector('.name').oninput = (e) => set('name', e.target.value);
    row.querySelector('.color').oninput = (e) => set('color', e.target.value);
    box.appendChild(row);
  }
}
async function applyDefaultsToRows() {
  for (const l of P.lanes) {
    const base = PRESETS.find(p => p.key === l.part); if (!base) continue;
    const p = presetLook(base); l.name = p.name; l.icon = p.icon; l.color = p.color;
  }
  analyse(); renderLanes(); save();
}

// Add an already-decoded part (from the splitter). Near-silent parts start hidden.
async function addStemBuffer(buf, lane) {
  buffers.set(lane.id, buf);
  lane.env = envelope(buf);
  if (lane.env.ref < 0.004) { lane.visible = false; lane.muted = true; lane.file += ' (almost silent)'; }
  P.lanes.push(lane);
  P.lanes.sort((a, b) => (a.order ?? 9) - (b.order ?? 9));
  await db.put('stem:' + lane.id, wavBlob(buf));
  return lane;
}
async function addStemFile(file, lane) {
  const ab = await file.arrayBuffer();
  const buf = await audio().decodeAudioData(ab.slice(0));
  lane = lane || guessLane(file.name);
  buffers.set(lane.id, buf);
  lane.env = envelope(buf);
  if (!P.lanes.includes(lane)) {
    P.lanes.push(lane);
    P.lanes.sort((a, b) => (a.order ?? 9) - (b.order ?? 9));
    await db.put('stem:' + lane.id, file);
  }
  return lane;
}
function analyse() {
  for (const l of P.lanes) if (l.env) l.clips = detectClips(l.env, { threshold: P.layout.threshold, minGap: P.layout.minGap });
  P.callouts = buildCallouts(P.lanes, P.layout.calloutMode);
  const envs = P.lanes.filter(l => l.env && !l.muted && l.visible).map(l => l.env);
  media.peaks = envs.length ? mixEnvelope(envs) : null;
}

// ---------------- persistence ----------------
let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const lanes = P.lanes.map(({ env, clips, _gain, ...rest }) => rest);
    const { callouts, ...rest } = P;
    db.put('project', { ...rest, lanes });
  }, 400);
}
async function load() {
  const saved = await db.get('project');
  if (saved) {
    P = { ...structuredClone(DEFAULTS), ...saved, brand: { ...DEFAULTS.brand, ...saved.brand }, layout: { ...DEFAULTS.layout, ...saved.layout }, range: { ...DEFAULTS.range, ...saved.range }, split: { ...DEFAULTS.split, ...saved.split, ...(saved.split && saved.split.end == null ? { end: (saved.split.start || 0) + (saved.split.len || 60) } : {}) }, defaults: { ...(saved.defaults || {}) } };
    const keep = [];
    for (const l of P.lanes) {
      const f = await db.get('stem:' + l.id);
      if (!f) continue;
      try { await addStemFile(f, l); keep.push(l); } catch (e) { console.warn('stem failed', e); }
    }
    P.lanes = keep;
  }
  const hf = await db.get('header'); if (hf) await setHeader(hf, false);
  const lf = await db.get('logo'); if (lf) await setLogo(lf, false);
}

// ---------------- header / logo ----------------
let headerURL = null;
async function setHeader(file, store = true) {
  if (headerURL) URL.revokeObjectURL(headerURL);
  if (media.header?.pause) media.header.pause();
  media.header = null;
  if (!file) { headerURL = null; if (store) await db.del('header'); updateHeaderInfo(); return; }
  headerURL = URL.createObjectURL(file);
  if (file.type.startsWith('image/')) {
    const img = new Image(); img.src = headerURL; await img.decode().catch(() => {}); media.header = img;
  } else {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = headerURL;
    await new Promise((res) => { v.onloadeddata = res; v.onerror = res; setTimeout(res, 8000); });
    media.header = v; syncVideo(true); connectVideo();
  }
  if (store) await db.put('header', file);
  updateHeaderInfo();
}
function updateHeaderInfo() {
  const h = media.header;
  $('#headerInfo').textContent = !h ? 'Nothing loaded — your title shows instead.'
    : h.tagName === 'VIDEO' ? `Video loaded (${fmt(h.duration || 0)} long).` : 'Image loaded.';
  const vo = $('#videoOffset'); vo.max = Math.max(1, Math.floor(h?.duration || 60));
}
async function setLogo(file, store = true) {
  if (!file) { media.logo = null; if (store) await db.del('logo'); return; }
  const img = new Image(); img.src = URL.createObjectURL(file); await img.decode().catch(() => {});
  media.logo = img; if (store) await db.put('logo', file);
}

// ---------------- UI binding ----------------
const getK = (k) => k.split('.').reduce((o, p) => o?.[p], P);
const setK = (k, v) => { const ps = k.split('.'); const last = ps.pop(); ps.reduce((o, p) => o[p], P)[last] = v; };
function bindInputs() {
  document.querySelectorAll('[data-k]').forEach(el => {
    const k = el.dataset.k;
    const sync = () => {
      const v = getK(k);
      if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
      const out = document.querySelector(`[data-v="${k}"]`);
      const unit = /Freq/.test(k) ? ' Hz' : /range|split\.(start|len)|Offset|Dur|Gap/.test(k) ? 's' : '';
      if (out) out.textContent = typeof v === 'number' ? (Number.isInteger(v) ? v : v.toFixed(unit === 's' ? 1 : 2)) + unit : v;
    };
    el._sync = sync; sync();
    el.addEventListener('input', () => {
      let v = el.type === 'checkbox' ? el.checked : el.type === 'range' || el.type === 'number' ? parseFloat(el.value) : el.value;
      setK(k, v); sync();
      if (k === 'split.start' || k === 'split.end') clampSelection(k);
      if (/threshold|minGap|calloutMode/.test(k)) analyse();
      if (k === 'videoOffset' || k === 'videoLoop') syncVideo(true);
      if (k === 'videoSound' || k === 'videoVolume') { audio(); updateVideoGain(); }
      if (k === 'brand.accent') document.documentElement.style.setProperty('--acc', v);
      save();
    });
  });
  document.documentElement.style.setProperty('--acc', P.brand.accent);
}
function refreshInputs() { document.querySelectorAll('[data-k]').forEach(el => el._sync && el._sync()); updateRangeLimits(); }

function updateRangeLimits() {
  const d = duration();
  $('#scrub').max = d.toFixed(2);
  $('#rStart').max = Math.max(0, d - 1).toFixed(1);
  $('#rLen').max = Math.min(120, Math.max(3, d)).toFixed(1);
}

function renderLanes() {
  const box = $('#lanes');
  if (!P.lanes.length) { box.innerHTML = '<div class="empty">No parts yet. Tap “Add stems”.</div>'; return; }
  box.innerHTML = '';
  P.lanes.forEach((l, i) => {
    const d = document.createElement('div'); d.className = 'lane'; d.style.borderColor = l.color;
    d.innerHTML = `
      <div class="top">
        <input type="text" class="icon" value="${l.icon}" aria-label="Icon">
        <input type="text" class="name" value="${escapeHtml(l.name)}" aria-label="Name">
        <input type="color" class="color" value="${l.color}">
      </div>
      <div class="row"><label style="min-width:70px">Volume</label><input type="range" class="vol" min="0" max="1.5" step="0.01" value="${l.volume}"></div>
      <div class="row"><label style="min-width:70px">Pop-up text</label><input type="text" class="ctext" placeholder="${escapeHtml(l.name.toUpperCase())}" value="${escapeHtml(l.calloutText || '')}"></div>
      <div class="toggles">
        <label><input type="checkbox" class="vis" ${l.visible ? 'checked' : ''}> Show</label>
        <label><input type="checkbox" class="snd" ${!l.muted ? 'checked' : ''}> Sound</label>
        <label><input type="checkbox" class="pop" ${l.callout ? 'checked' : ''}> Pop-up</label>
      </div>
      <div class="row" style="justify-content:flex-end">
        <button class="small up" ${i === 0 ? 'disabled' : ''}>▲</button>
        <button class="small down" ${i === P.lanes.length - 1 ? 'disabled' : ''}>▼</button>
        <button class="small del">Remove</button>
      </div>
      <p class="hint">${escapeHtml(l.file || '')} · ${(l.clips || []).length} section(s) detected</p>`;
    const q = (s) => d.querySelector(s);
    const changed = (re = true) => { if (re) analyse(); save(); };
    q('.icon').oninput = (e) => { l.icon = e.target.value.trim(); changed(false); };
    q('.name').oninput = (e) => { l.name = e.target.value; changed(); };
    q('.color').oninput = (e) => { l.color = e.target.value; d.style.borderColor = l.color; changed(); };
    q('.vol').oninput = (e) => { l.volume = parseFloat(e.target.value); if (l._gain) l._gain.gain.value = laneGain(l); changed(false); };
    q('.ctext').oninput = (e) => { l.calloutText = e.target.value; changed(); };
    q('.vis').onchange = (e) => { l.visible = e.target.checked; changed(); };
    q('.snd').onchange = (e) => { l.muted = !e.target.checked; if (l._gain) l._gain.gain.value = laneGain(l); changed(); };
    q('.pop').onchange = (e) => { l.callout = e.target.checked; changed(); };
    q('.up').onclick = () => { P.lanes.splice(i - 1, 0, P.lanes.splice(i, 1)[0]); changed(); renderLanes(); };
    q('.down').onclick = () => { P.lanes.splice(i + 1, 0, P.lanes.splice(i, 1)[0]); changed(); renderLanes(); };
    q('.del').onclick = async () => { P.lanes.splice(i, 1); buffers.delete(l.id); await db.del('stem:' + l.id); changed(); renderLanes(); updateRangeLimits(); };
    box.appendChild(d);
  });
}
function escapeHtml(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function fmt(s) { s = Math.max(0, s || 0); return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; }
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(t._h); t._h = setTimeout(() => t.style.display = 'none', ms); }

// ---------------- export ----------------
let exporting = false, recorder = null;
function pickMime() {
  const c = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return c.find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
}
async function waitSeeked(v) {
  if (!v || v.tagName !== 'VIDEO') return;
  await new Promise(res => { const h = () => { v.removeEventListener('seeked', h); res(); }; v.addEventListener('seeked', h); setTimeout(res, 1500); });
}
async function startExport() {
  if (exporting) { pause(); return; }
  if (!window.MediaRecorder || !canvas.captureStream) { toast('This browser can’t record video.'); return; }
  const start = P.range.start, end = Math.min(duration(), start + P.range.len);
  if (end - start < 1) { toast('Pick a longer section first.'); return; }
  audio(); pause();
  const fps = parseInt(P.fps, 10);
  const stream = new MediaStream([...canvas.captureStream(fps).getVideoTracks(), ...recDest.stream.getAudioTracks()]);
  const mime = pickMime();
  recorder = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: fps > 30 ? 14e6 : 9e6, audioBitsPerSecond: 192000 });
  const chunks = []; recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  let wake = null; try { wake = await navigator.wakeLock?.request('screen'); } catch {}
  exporting = true; $('#exportBtn').textContent = '■ Stop'; $('#result').innerHTML = ''; $('#exportInfo').textContent = 'Recording… keep this screen open.';
  pausedAt = start; syncVideo(true); await waitSeeked(media.header);
  const done = new Promise(res => recorder.onstop = res);
  recorder.start(1000);
  onStop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  play(start, end);
  await done;
  exporting = false; wake?.release?.();
  $('#exportBtn').textContent = '⏺ Record video'; $('#exportBar').style.width = '100%';
  const type = (recorder.mimeType || mime || 'video/webm').split(';')[0];
  const blob = new Blob(chunks, { type });
  const ext = type.includes('mp4') ? 'mp4' : 'webm';
  const name = `${(P.brand.title || 'reel').replace(/[^\w-]+/g, '_')}.${ext}`;
  const url = URL.createObjectURL(blob);
  $('#exportInfo').textContent = `Done — ${(blob.size / 1e6).toFixed(1)} MB ${ext.toUpperCase()}.` + (ext === 'webm' ? ' (Your browser saved WebM; most apps accept it, or convert to MP4 if one refuses.)' : '');
  const r = $('#result');
  r.innerHTML = `<video controls playsinline src="${url}"></video><div class="grid2" style="margin-top:8px"><a class="btn primary" href="${url}" download="${name}">⬇ Save</a><button id="shareBtn">↗ Share</button></div>`;
  const file = new File([blob], name, { type });
  $('#shareBtn').onclick = async () => {
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: P.brand.title }); } catch {} }
    else toast('Sharing isn’t available here — use Save instead.');
  };
}

// ---------------- main loop ----------------
function frame() {
  let t = now();
  if (playing) {
    const end = stopAt ?? duration();
    if (t >= end) { t = end; pause(); pausedAt = end; }
    syncVideo(false);
  }
  songTick();
  render(ctx, P, t, media);
  if (!scrubbing) $('#scrub').value = t;
  $('#time').textContent = `${fmt(t)} / ${fmt(duration())}`;
  if (exporting) { const s = P.range.start; $('#exportBar').style.width = `${Math.min(100, (t - s) / P.range.len * 100)}%`; }
  requestAnimationFrame(frame);
}

let scrubbing = false;
function wire() {
  document.querySelectorAll('nav.tabs button').forEach(b => b.onclick = () => {
    document.querySelectorAll('nav.tabs button').forEach(x => x.classList.toggle('on', x === b));
    document.querySelectorAll('section.pane').forEach(p => p.classList.toggle('on', p.id === 'pane-' + b.dataset.tab));
  });
  $('#playBtn').onclick = () => { if (exporting) return; playing ? pause() : play(pausedAt >= duration() - 0.05 ? 0 : pausedAt); };
  const sc = $('#scrub');
  sc.addEventListener('pointerdown', () => scrubbing = true);
  sc.addEventListener('pointerup', () => scrubbing = false);
  sc.addEventListener('input', () => { if (!exporting) seek(parseFloat(sc.value)); });
  $('#stemFiles').onchange = async (e) => {
    const files = [...e.target.files]; e.target.value = '';
    for (const f of files) {
      toast(`Loading ${f.name}…`, 6000);
      try { await addStemFile(f); } catch (err) { toast(`Couldn’t read ${f.name}`); console.error(err); }
    }
    analyse(); renderLanes(); updateRangeLimits(); save(); toast('Parts loaded');
  };
  $('#clearStems').onclick = async () => {
    if (!P.lanes.length || !confirm('Remove all parts?')) return;
    pause(); for (const l of P.lanes) await db.del('stem:' + l.id);
    P.lanes = []; buffers.clear(); analyse(); renderLanes(); updateRangeLimits(); save();
  };
  $('#headerFile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) { await setHeader(f); updateRangeLimits(); } };
  $('#clearHeader').onclick = () => setHeader(null);
  $('#logoFile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) await setLogo(f); };
  $('#clearLogo').onclick = () => setLogo(null);
  $('#previewRange').onclick = () => { if (!exporting) play(P.range.start, Math.min(duration(), P.range.start + P.range.len)); };
  $('#exportBtn').onclick = startExport;
  wireSplitter();
  $('#applyDefaults').onclick = () => { applyDefaultsToRows(); toast('Rows updated'); };
  $('#resetDefaults').onclick = () => { if (!confirm('Go back to the original names, icons and colors?')) return; P.defaults = {}; renderDefaults(); save(); };

  // install prompt
  let deferred = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; $('#installBtn').style.display = 'inline-flex'; });
  $('#installBtn').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('#installBtn').style.display = 'none'; };
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

// ---------------- song player (pick start / end) ----------------
let song = null, splitCtrl = null;
let songSrc = null, songStartCtx = 0, songPos = 0, songPlaying = false, songStopAt = null;
const MAX_LEN = 120, MIN_LEN = 3;
function songNow() { return songPlaying ? actx.currentTime - songStartCtx : songPos; }
function playSong(from, until = null) {
  if (!song) return;
  if (playing) pause();
  stopSong();
  const c = audio(), s = c.createBufferSource();
  s.buffer = song.buf; s.connect(c.destination); s.start(0, Math.max(0, from));
  songSrc = s; songStartCtx = c.currentTime - from; songPlaying = true; songStopAt = until;
  $('#songPlay').textContent = '⏸';
}
function stopSong() {
  if (songPlaying) songPos = Math.min(songNow(), song?.buf.duration || 0);
  if (songSrc) { try { songSrc.stop(); } catch {} songSrc = null; }
  songPlaying = false; songStopAt = null;
  const b = $('#songPlay'); if (b) b.textContent = '▶';
}
function songTick() {
  if (!song) return;
  if (songPlaying) {
    const t = songNow();
    if ((songStopAt != null && t >= songStopAt) || t >= song.buf.duration) { stopSong(); if (songStopAt == null) songPos = 0; }
  }
  drawSongWave();
}
function fmt1(s) { s = Math.max(0, s || 0); return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`; }
function clampSelection(moved) {
  if (!song) return;
  const d = song.buf.duration; let { start, end } = P.split;
  start = Math.max(0, Math.min(start, d - MIN_LEN)); end = Math.max(MIN_LEN, Math.min(end, d));
  if (moved === 'split.start') { if (end - start < MIN_LEN) end = Math.min(d, start + MIN_LEN); if (end - start > MAX_LEN) end = start + MAX_LEN; }
  else { if (end - start < MIN_LEN) start = Math.max(0, end - MIN_LEN); if (end - start > MAX_LEN) start = end - MAX_LEN; }
  P.split.start = +start.toFixed(1); P.split.end = +end.toFixed(1);
  refreshSelection();
}
function refreshSelection() {
  if (!song) return;
  $('#sStart').value = P.split.start; $('#sEnd').value = P.split.end;
  $('#sStartV').textContent = fmt1(P.split.start); $('#sEndV').textContent = fmt1(P.split.end);
  const len = P.split.end - P.split.start;
  $('#selInfo').textContent = `Splitting ${fmt1(P.split.start)} → ${fmt1(P.split.end)} · ${fmt1(len)} long (max 2:00)`;
}
function drawSongWave() {
  const cv = $('#songWave'); if (!cv || !song || cv.offsetParent === null) return;
  const g = cv.getContext('2d'), w = cv.width, h = cv.height, d = song.buf.duration, env = song.env;
  g.clearRect(0, 0, w, h);
  const x0 = P.split.start / d * w, x1 = P.split.end / d * w;
  g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(0, 0, w, h);
  g.fillStyle = P.brand.accent; g.globalAlpha = 0.22; g.fillRect(x0, 0, x1 - x0, h); g.globalAlpha = 1;
  const per = env.length / w;
  for (let x = 0; x < w; x += 2) {
    let m = 0; for (let i = Math.floor(x * per); i < Math.floor((x + 2) * per); i++) m = Math.max(m, env[i] || 0);
    const bh = Math.max(2, m * h * 0.9);
    g.fillStyle = x >= x0 && x <= x1 ? '#fff' : '#6b7190';
    g.fillRect(x, (h - bh) / 2, 1.5, bh);
  }
  g.fillStyle = P.brand.accent; g.fillRect(x0 - 2, 0, 4, h); g.fillRect(x1 - 2, 0, 4, h);
  const px = songNow() / d * w; g.fillStyle = P.brand.playhead; g.fillRect(px - 2, 0, 4, h);
  $('#songTime').textContent = `${fmt1(songNow())} / ${fmt1(d)}`;
}

// ---------------- splitter ----------------
async function wireSplitter() {
  const info = $('#splitInfo'), btn = $('#splitBtn'), bar = $('#splitBar'), stage = $('#splitStage');
  const prob = lastSplitProblem();
  if (prob) stage.textContent = `Last split didn't finish (it stopped during: ${prob}). That usually means the phone ran out of memory. Try a shorter part, close other apps, and keep Fast mode off.`;
  const firstTime = !(await modelIsDownloaded());
  $('#splitHint').textContent = firstTime
    ? `The first split downloads the splitter (${MODEL_MB} MB, one time only), so use Wi-Fi. After that it works offline.`
    : 'Splitter is downloaded and ready.';
  $('#songFile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    stopSong(); info.textContent = `Reading ${f.name}…`;
    try {
      const buf = await audio().decodeAudioData(await f.arrayBuffer());
      song = { buf, name: f.name, file: f, env: envelope(buf, 50) };
      const d = buf.duration;
      $('#sStart').max = d.toFixed(1); $('#sEnd').max = d.toFixed(1);
      songPos = 0; P.split.start = 0; P.split.end = Math.min(d, 60);
      clampSelection('split.start');
      info.textContent = `${f.name} · ${fmt(d)} long. Play it, then set where to start and end.`;
      $('#songPlayer').style.display = 'block';
      btn.disabled = false;
      $('#useAsVideo').style.display = f.type.startsWith('video/') ? 'flex' : 'none';
    } catch (err) { console.error(err); info.textContent = `Couldn’t read that file. Try an MP3, M4A, WAV or MP4.`; }
  };
  $('#songPlay').onclick = () => { if (songPlaying) stopSong(); else playSong(songPos >= song.buf.duration - 0.05 ? 0 : songPos); };
  $('#setStart').onclick = () => { P.split.start = songNow(); clampSelection('split.start'); save(); };
  $('#setEnd').onclick = () => { P.split.end = songNow(); clampSelection('split.end'); save(); };
  $('#playSel').onclick = () => playSong(P.split.start, P.split.end);
  const wave = $('#songWave');
  const seekWave = (e) => {
    const r = wave.getBoundingClientRect(), t = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * song.buf.duration;
    if (songPlaying) playSong(t); else songPos = t;
  };
  wave.addEventListener('pointerdown', (e) => { if (!song) return; wave.setPointerCapture(e.pointerId); seekWave(e); });
  wave.addEventListener('pointermove', (e) => { if (song && e.buttons) seekWave(e); });

  btn.onclick = async () => {
    if (splitCtrl) { splitCtrl.abort(); return; }
    if (!song) return;
    if (P.lanes.length && !confirm('Replace the parts you have now with the new split?')) return;
    pause(); stopSong();
    splitCtrl = new AbortController();
    btn.textContent = '■ Cancel'; bar.style.width = '0%'; stage.textContent = 'Preparing…';
    let wake = null; try { wake = await navigator.wakeLock?.request('screen'); } catch {}
    try {
      const start = P.split.start, len = Math.min(MAX_LEN, P.split.end - start);
      const res = await splitAudio(song.buf, start, len, {
        stage: (t) => stage.textContent = t,
        progress: (p) => bar.style.width = `${Math.round(p * 100)}%`,
      }, splitCtrl.signal, { gpu: P.split.gpu });
      stage.textContent = 'Building rows…';
      for (const l of P.lanes) await db.del('stem:' + l.id);
      P.lanes = []; buffers.clear();
      const ctx = audio(), sr = res.sampleRate, label = `${song.name} ${fmt(start)}–${fmt(start + len)}`;
      for (const key of ['drums', 'bass', 'guitar', 'piano', 'vocals']) {
        await addStemBuffer(makeBuffer(ctx, res.stems[key], sr), laneFromPreset(key, `${key} · ${label}`));
        res.stems[key] = null; // free memory as we go
      }
      const other = makeBuffer(ctx, res.stems.other, sr); res.stems.other = null;
      if (P.split.melody) {
        const mh = await splitMelody(ctx, other, P.split.melodyFreq);
        await addStemBuffer(mh.melody, laneFromPreset('melody', `high part of other · ${label}`));
        await addStemBuffer(mh.harmony, laneFromPreset('other', `low part of other · ${label}`));
      } else await addStemBuffer(other, laneFromPreset('other', `other · ${label}`));
      if ($('#useAsVideoBox').checked && song.file.type.startsWith('video/')) { await setHeader(song.file); P.videoOffset = start; }
      P.range.start = 0; P.range.len = Math.min(MAX_LEN, len); pausedAt = 0;
      analyse(); renderLanes(); refreshInputs(); save();
      stage.textContent = `Done — ${P.lanes.filter(l => l.visible).length} parts ready. Press ▶ at the top to hear it.`;
      $('#splitHint').textContent = 'Splitter is downloaded and ready.';
    } catch (err) {
      console.error(err);
      stage.textContent = err.name === 'AbortError' ? 'Cancelled.' : `Split failed: ${err.message || err}`;
    } finally {
      splitCtrl = null; wake?.release?.(); btn.textContent = '✂ Split into parts';
    }
  };
}

(async function main() {
  wire();
  try { await load(); } catch (e) { console.warn('load failed', e); }
  bindInputs(); analyse(); renderLanes(); renderDefaults(); refreshInputs();
  requestAnimationFrame(frame);
  window.__app = { P, media, buffers, analyse, renderLanes, addStemFile, setHeader, setLogo, play, pause, seek, now, refreshInputs };
})();
