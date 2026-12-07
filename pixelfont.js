// Original 5x7 bitmap font for the retro "callout" look.
const G = {
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110', D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '01110 00100 00100 00100 00100 00100 01110', J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 10001 11001 10101 10011 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110', V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 10101 01010', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
  0: '01110 10001 10011 10101 11001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110',
  2: '01110 10001 00001 00010 00100 01000 11111', 3: '11110 00001 00001 01110 00001 00001 11110',
  4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110',
  6: '00110 01000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110', 9: '01110 10001 10001 01111 00001 00010 01100',
  '-': '00000 00000 00000 11111 00000 00000 00000', '!': '00100 00100 00100 00100 00100 00000 00100',
  '?': '01110 10001 00001 00010 00100 00000 00100', '.': '00000 00000 00000 00000 00000 01100 01100',
  ':': '00000 01100 01100 00000 01100 01100 00000', "'": '00100 00100 01000 00000 00000 00000 00000',
  '&': '01100 10010 10100 01000 10101 10010 01101', '/': '00001 00010 00010 00100 01000 01000 10000',
  '#': '01010 01010 11111 01010 11111 01010 01010', '+': '00000 00100 00100 11111 00100 00100 00000',
  ',': '00000 00000 00000 00000 01100 00100 01000', '(': '00010 00100 01000 01000 01000 00100 00010',
  ')': '01000 00100 00010 00010 00010 00100 01000', '@': '01110 10001 10111 10101 10111 10000 01111',
  '_': '00000 00000 00000 00000 00000 00000 11111', '"': '01010 01010 00000 00000 00000 00000 00000', ' ': '00000 00000 00000 00000 00000 00000 00000',
};
const CACHE = {};
function glyph(ch) {
  ch = ch.toUpperCase();
  if (!CACHE[ch]) CACHE[ch] = (G[ch] || G['?']).split(' ').map(r => [...r].map(c => c === '1'));
  return CACHE[ch];
}

export function pixelTextWidth(text, px) { return text.length ? (text.length * 6 - 1) * px : 0; }

function parseColor(c) {
  const cv = parseColor.cv || (parseColor.cv = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true }));
  cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1);
  return cv.getImageData(0, 0, 1, 1).data;
}

// Build the text as a tiny bitmap (1 cell = 1 pixel): fill, 1-cell outline, shadow, highlight.
const BMP = new Map();
function bitmap(text, fill, outline, shadow, highlight) {
  const key = [text, fill, outline, shadow, highlight].join('|');
  if (BMP.has(key)) return BMP.get(key);
  const o = outline ? 1 : 0, sh = shadow ? 1 : 0;
  const tw = Math.max(1, text.length * 6 - 1), w = tw + o * 2 + sh, h = 7 + o * 2 + sh;
  const F = new Uint8Array(w * h);
  [...text].forEach((ch, i) => { const g = glyph(ch);
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (g[r][c]) F[(r + o) * w + i * 6 + c + o] = 1; });
  const O = new Uint8Array(w * h);
  if (o) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (F[y * w + x]) continue;
    for (let dy = -1; dy <= 1 && !O[y * w + x]; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < h && xx >= 0 && xx < w && F[yy * w + xx]) { O[y * w + x] = 1; break; }
    }
  }
  const cvs = new OffscreenCanvas(w, h), cx = cvs.getContext('2d'), img = cx.createImageData(w, h);
  const cf = parseColor(fill), co = outline && parseColor(outline), cs = shadow && parseColor(shadow), chl = highlight && parseColor(highlight);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x; let col = null;
    if (F[k]) col = chl && y - o < 2 ? chl : cf;
    else if (O[k]) col = co;
    else if (sh && x > 0 && y > 0 && (F[k - w - 1] || O[k - w - 1])) col = cs;
    if (col) img.data.set(col, k * 4);
  }
  cx.putImageData(img, 0, 0);
  const res = { cvs, o };
  if (BMP.size > 200) BMP.clear();
  BMP.set(key, res); return res;
}

// Draws text with outline + drop shadow. (x,y) = top-left of the letters. Returns width.
export function drawPixelText(ctx, text, x, y, px, { fill = '#fff', outline = '#000', shadow = 'rgba(0,0,0,.5)', highlight = null } = {}) {
  if (!text) return 0;
  const { cvs, o } = bitmap(text.toUpperCase(), fill, outline, shadow, highlight);
  const prev = ctx.imageSmoothingEnabled; ctx.imageSmoothingEnabled = false;
  ctx.drawImage(cvs, Math.round(x - o * px), Math.round(y - o * px), cvs.width * px, cvs.height * px);
  ctx.imageSmoothingEnabled = prev;
  return pixelTextWidth(text, px);
}
