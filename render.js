import { drawPixelText, pixelTextWidth } from './pixelfont.js';

export const W = 1080, H = 1920;

export function shade(hex, amt) { // amt -1..1 (neg = darker)
  let c = hex.replace('#', ''); if (c.length === 3) c = [...c].map(x => x + x).join('');
  const n = parseInt(c, 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const t = amt < 0 ? 0 : 255, p = Math.abs(amt);
  r = Math.round((t - r) * p + r); g = Math.round((t - g) * p + g); b = Math.round((t - b) * p + b);
  return `rgb(${r},${g},${b})`;
}

const FONTS = {
  bold: '"Arial Black", "Helvetica Neue", Arial, sans-serif',
  rounded: '"Trebuchet MS", "Segoe UI", Roboto, sans-serif',
  mono: '"Courier New", "Roboto Mono", monospace',
  serif: 'Georgia, "Times New Roman", serif',
};

// Generic text: pixel font or a system font. align: 'left' | 'center'. y = top.
export function drawText(ctx, str, x, y, size, color, font, { align = 'left', outline = null, shadow = false, maxW = 0 } = {}) {
  if (!str) return 0;
  if (font === 'pixel') {
    let px = Math.max(1, Math.round(size / 7));
    if (maxW) while (px > 1 && pixelTextWidth(str, px) > maxW) px--;
    const w = pixelTextWidth(str, px);
    const sx = align === 'center' ? x - w / 2 : x;
    drawPixelText(ctx, str, sx, y, px, { fill: color, outline, shadow: shadow ? 'rgba(0,0,0,.45)' : null });
    return w;
  }
  ctx.save();
  let fs = size;
  const setF = () => ctx.font = `900 ${fs}px ${FONTS[font] || FONTS.bold}`;
  setF();
  if (maxW) while (fs > 8 && ctx.measureText(str).width > maxW) { fs -= 2; setF(); }
  ctx.textAlign = align; ctx.textBaseline = 'top';
  if (shadow) { ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillText(str, x + fs * 0.08, y + fs * 0.08); }
  if (outline) { ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(2, fs * 0.16); ctx.strokeStyle = outline; ctx.strokeText(str, x, y); }
  ctx.fillStyle = color; ctx.fillText(str, x, y);
  const w = ctx.measureText(str).width; ctx.restore(); return w;
}

function mediaSize(el) {
  if (!el) return null;
  const w = el.videoWidth || el.naturalWidth || el.width, h = el.videoHeight || el.naturalHeight || el.height;
  return w && h ? [w, h] : null;
}
export function drawCover(ctx, el, x, y, w, h, fit = 'cover', focusY = 0.5) {
  const s = mediaSize(el); if (!s) return false;
  const [mw, mh] = s;
  if (fit === 'contain') {
    const k = Math.min(w / mw, h / mh), dw = mw * k, dh = mh * k;
    ctx.drawImage(el, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  } else {
    const k = Math.max(w / mw, h / mh), sw = w / k, sh = h / k;
    ctx.drawImage(el, (mw - sw) / 2, (mh - sh) * focusY, sw, sh, x, y, w, h);
  }
  return true;
}

export function buildCallouts(lanes, mode) {
  const ev = [];
  for (const l of lanes) {
    if (!l.visible || !l.callout || !l.clips) continue;
    const list = mode === 'first' ? l.clips.slice(0, 1) : l.clips;
    for (const c of list) ev.push({ t: c.start, text: (l.calloutText || l.name).toUpperCase(), color: l.color });
  }
  return ev.sort((a, b) => a.t - b.t);
}

export function render(ctx, P, t, M) {
  const B = P.brand, L = P.layout;
  const font = B.font;
  ctx.save();
  ctx.fillStyle = B.bg; ctx.fillRect(0, 0, W, H);
  const headerH = L.headerH, footerH = L.footerH;

  // ---------- header / background media ----------
  const hasMedia = M.header && mediaSize(M.header);
  if (L.headerMode === 'background' && hasMedia) {
    ctx.globalAlpha = L.bgOpacity; drawCover(ctx, M.header, 0, 0, W, H, 'cover', L.focusY); ctx.globalAlpha = 1;
  } else if (hasMedia) {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, headerH);
    drawCover(ctx, M.header, 0, 0, W, headerH, L.headerFit, L.focusY);
  } else if (L.headerMode !== 'background') {
    const g = ctx.createLinearGradient(0, 0, 0, headerH);
    g.addColorStop(0, shade(B.accent, -0.35)); g.addColorStop(1, shade(B.accent, -0.7));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, headerH);
    // retro stripes
    ctx.globalAlpha = 0.12; ctx.fillStyle = '#fff';
    for (let i = 0; i < 6; i++) ctx.fillRect(0, headerH - 30 - i * 26, W, 8 - i);
    ctx.globalAlpha = 1;
    if (M.logo && !L.showTitle) {
      const s = headerH * 0.7; drawCover(ctx, M.logo, (W - s) / 2, (headerH - s) / 2, s, s, 'contain');
    }
  }
  if (L.showTitle && B.title) {
    const size = Math.min(110, headerH * 0.22);
    const ty = L.headerMode === 'background' ? 70 : headerH / 2 - size * (B.subtitle ? 0.9 : 0.5);
    drawText(ctx, B.title, W / 2, ty, size, '#fff', font, { align: 'center', outline: '#111', shadow: true, maxW: W - 80 });
    if (B.subtitle) drawText(ctx, B.subtitle, W / 2, ty + size * 1.35, size * 0.5, B.accent, font, { align: 'center', outline: '#111', maxW: W - 120 });
  }

  // ---------- lanes ----------
  const lanes = P.lanes.filter(l => l.visible);
  const top = headerH, bottom = H - footerH, areaH = bottom - top;
  const n = Math.max(1, lanes.length), laneH = areaH / n;
  const labelW = L.labelW, trackX = labelW, trackW = W - labelW;
  const playX = trackX + trackW * L.playheadPos;
  const pps = L.pps, off = P.offset;
  const tm = t - off; // time in stem coordinates
  const vis0 = tm - (playX - trackX) / pps, vis1 = tm + (W - playX) / pps;
  const xOf = (s) => playX + (s - tm) * pps;

  if (L.headerMode === 'background' && hasMedia) { ctx.globalAlpha = 0.55; }
  ctx.fillStyle = B.laneBg; ctx.fillRect(trackX, top, trackW, areaH);
  ctx.globalAlpha = 1;

  ctx.save(); ctx.beginPath(); ctx.rect(trackX, top, trackW, areaH); ctx.clip();
  const actives = [];
  lanes.forEach((l, i) => {
    const y = top + i * laneH;
    const dark = shade(l.color, -0.5), headH = Math.min(40, laneH * 0.2);
    const env = l.env, rate = M.envRate;
    const bodyTop = y + 2 + headH, bodyH = laneH - headH - 6, mid = bodyTop + bodyH / 2, amp = bodyH * 0.46;
    const lite = shade(l.color, 0.55), past = shade(l.color, 0.2);
    for (const c of l.clips || []) {
      if (c.end < vis0 || c.start > vis1) continue;
      const x0 = xOf(c.start) - 4, x1 = xOf(c.end) + 4;
      ctx.fillStyle = dark; ctx.globalAlpha = 0.94; ctx.fillRect(x0, y + 2, x1 - x0, laneH - 4); ctx.globalAlpha = 1;
      ctx.fillStyle = l.color; ctx.fillRect(x0, y + 2, x1 - x0, headH);
      ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(x0, y + 2, 4, laneH - 4);
      ctx.save(); ctx.beginPath(); ctx.rect(x0, y, x1 - x0, headH + 2); ctx.clip();
      drawText(ctx, l.name, Math.max(x0 + 10, trackX + 8), y + 2 + headH * 0.18, headH * 0.62, '#fff', font, { shadow: true });
      ctx.restore();
      if (!env) continue;
      // waveform inside clip, split at playhead: played part brighter
      const xa = Math.max(x0 + 4, trackX), xb = Math.min(x1 - 2, W);
      for (const [p0, p1, col] of [[xa, Math.min(xb, playX), lite], [Math.max(xa, playX), xb, past]]) {
        if (p1 <= p0) continue;
        ctx.beginPath();
        const val = (x) => { const k = Math.floor((tm + (x - playX) / pps) * rate); return k >= 0 && k < env.length ? env[k] : 0; };
        for (let x = p0; x <= p1; x += 3) ctx.lineTo(x, mid - Math.max(1.5, val(x) * amp));
        ctx.lineTo(p1, mid - Math.max(1.5, val(p1) * amp));
        for (let x = p1; x >= p0; x -= 3) ctx.lineTo(x, mid + Math.max(1.5, val(x) * amp));
        ctx.closePath(); ctx.fillStyle = col; ctx.fill();
      }
    }
    let active = 0;
    if (env && !l.muted) {
      const k = Math.floor(tm * rate);
      if (k >= 0 && k < env.length && (l.clips || []).some(c => tm >= c.start && tm <= c.end)) active = env[k];
    }
    actives[i] = active;
    ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(trackX, y + laneH - 2, trackW, 3);
  });
  ctx.restore();

  // labels column
  lanes.forEach((l, i) => {
    const y = top + i * laneH, a = actives[i];
    ctx.fillStyle = l.color; ctx.fillRect(0, y, labelW, laneH);
    if (a) { ctx.fillStyle = `rgba(255,255,255,${0.12 + 0.18 * a})`; ctx.fillRect(0, y, labelW, laneH); }
    ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.fillRect(labelW - 6, y, 6, laneH);
    ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(0, y + laneH - 2, labelW, 3);
    const ts = Math.min(42, laneH * 0.22);
    drawText(ctx, l.name, 12, y + 10, ts, '#fff', font, { shadow: true, maxW: labelW - 24 });
    if (l.icon) {
      const is = Math.min(laneH * 0.45, labelW * 0.4);
      ctx.save(); ctx.globalAlpha = a ? 0.55 + 0.45 * a : 0.28; ctx.font = `${is}px sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const bump = a ? 1 + 0.08 * a : 1;
      ctx.translate(labelW / 2, y + laneH * 0.58); ctx.scale(bump, bump); ctx.fillText(l.icon, 0, 0); ctx.restore();
    }
    // activity light
    ctx.beginPath(); ctx.arc(labelW - 30, y + laneH - 24, 9, 0, 7);
    ctx.fillStyle = a ? '#7dff6b' : 'rgba(0,0,0,.35)'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.stroke();
  });

  // playhead
  ctx.save(); ctx.shadowColor = B.playhead; ctx.shadowBlur = 24; ctx.fillStyle = B.playhead;
  ctx.fillRect(playX - 3, top, 6, areaH); ctx.restore();
  ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.fillRect(playX - 1, top, 2, areaH);

  // callouts
  if (L.showCallouts && P.callouts) {
    const dur = L.calloutDur;
    let ev = null;
    for (const e of P.callouts) { if (e.t - off <= t && t < e.t - off + dur) ev = e; if (e.t - off > t) break; }
    if (ev) {
      const p = (t - (ev.t - off)) / dur;
      const pop = p < 0.08 ? p / 0.08 * 1.18 : p < 0.16 ? 1.18 - (p - 0.08) / 0.08 * 0.18 : 1;
      const alpha = p > 0.82 ? (1 - p) / 0.18 : 1;
      const cy = top + areaH * 0.42;
      ctx.save(); ctx.globalAlpha = Math.max(0, alpha);
      ctx.translate(W / 2, cy); ctx.scale(pop, pop);
      if (font === 'pixel') {
        const px = Math.max(4, Math.min(22, Math.floor((W * 0.86) / (ev.text.length * 6))));
        const w = pixelTextWidth(ev.text, px);
        drawPixelText(ctx, ev.text, -w / 2, -3.5 * px, px, { fill: ev.color, outline: '#0d0d0d', shadow: 'rgba(0,0,0,.5)', highlight: shade(ev.color, 0.35) });
      } else {
        drawText(ctx, ev.text, 0, -70, 150, ev.color, font, { align: 'center', outline: '#0d0d0d', shadow: true, maxW: W * 0.88 });
      }
      ctx.restore();
    }
  }

  // ---------- footer ----------
  const fy = bottom;
  ctx.fillStyle = B.footerBg; ctx.fillRect(0, fy, W, footerH);
  if (L.showWaveform && M.peaks) {
    const pk = M.peaks, rate = M.peaksRate, wpps = pps * 0.9;
    const midY = fy + Math.min(110, footerH * 0.4), amp = Math.min(80, footerH * 0.3);
    ctx.beginPath();
    for (let x = 0; x <= W; x += 3) {
      const ts = t + (x - playX) / wpps, idx = Math.floor(ts * rate);
      const v = idx >= 0 && idx < pk.length ? pk[idx] : 0;
      ctx.lineTo(x, midY - v * amp);
    }
    for (let x = W; x >= 0; x -= 3) {
      const ts = t + (x - playX) / wpps, idx = Math.floor(ts * rate);
      const v = idx >= 0 && idx < pk.length ? pk[idx] : 0;
      ctx.lineTo(x, midY + v * amp);
    }
    ctx.closePath(); ctx.fillStyle = shade(B.accent, 0.2); ctx.globalAlpha = 0.85; ctx.fill(); ctx.globalAlpha = 1;
    ctx.fillStyle = B.playhead; ctx.fillRect(playX - 2, midY - amp - 6, 4, amp * 2 + 12);
  }
  // brand strip
  const by = fy + footerH - Math.min(130, footerH * 0.5);
  const lh = Math.min(96, footerH * 0.38);
  let bx = 36;
  if (M.logo) {
    ctx.save(); ctx.beginPath(); ctx.arc(bx + lh / 2, by + lh / 2, lh / 2, 0, 7); ctx.clip();
    drawCover(ctx, M.logo, bx, by, lh, lh, 'cover'); ctx.restore();
    ctx.beginPath(); ctx.arc(bx + lh / 2, by + lh / 2, lh / 2, 0, 7); ctx.lineWidth = 4; ctx.strokeStyle = B.accent; ctx.stroke();
    bx += lh + 24;
  }
  drawText(ctx, B.channel, bx, by + lh * 0.12, lh * 0.42, '#fff', font, { maxW: W - bx - 36 });
  if (B.handle) drawText(ctx, B.handle, bx, by + lh * 0.62, lh * 0.3, B.accent, font === 'pixel' ? 'pixel' : 'rounded', { maxW: W - bx - 36 });

  ctx.restore();
}
