import { stepNumber, roundRect, outputSize, bounds } from './model.js';

export const FONT = '"Segoe UI", -apple-system, BlinkMacSystemFont, "Noto Sans", Roboto, sans-serif';
export const LINE_HEIGHT = 1.3;
export const textFont = (size) => `600 ${size}px ${FONT}`;

export const BACKGROUNDS = {
  sunset: ['#ff9a6b', '#e8508a'],
  ocean: ['#3aa8d8', '#2456b8'],
  forest: ['#8bcf8f', '#1f7a63'],
  dusk: ['#7d7fd6', '#3b3168'],
  sand: ['#f3e3c7', '#d9b48a'],
  white: ['#ffffff', '#ffffff'],
  gray: ['#e6e8ec', '#c9cdd4'],
  black: ['#2a2d33', '#101215'],
};

const measureCtx = document.createElement('canvas').getContext('2d');

export const textPad = (s) => (s.textStyle === 'box' ? s.size * 0.35 : 0);

export function layoutText(s) {
  measureCtx.font = textFont(s.size);
  const lines = s.text.split('\n');
  const pad = textPad(s);
  s.w = Math.max(s.size * 0.5, ...lines.map((l) => measureCtx.measureText(l).width)) + pad * 2;
  s.h = lines.length * s.size * LINE_HEIGHT + pad * 2;
  return s;
}

/** Màu chữ đọc được trên nền color. */
export function contrast(color) {
  const n = parseInt(color.slice(1), 16);
  const lum = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum > 160 ? '#1b1d21' : '#ffffff';
}

export function newCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

const blurCache = new WeakMap(); // ảnh gốc -> Map(khoá -> canvas)

function blurPatch(base, s) {
  let cache = blurCache.get(base);
  if (!cache) blurCache.set(base, (cache = new Map()));
  const r = roundRect(s);
  const key = [r.x, r.y, r.w, r.h, s.mode, s.amount].join();
  if (cache.has(key)) return cache.get(key);
  // Thu nhỏ rồi phóng to: thông tin gốc mất thật, không khôi phục lại được từ ảnh xuất ra
  const cell = Math.max(2, s.amount);
  const sw = Math.max(1, Math.round(r.w / cell));
  const sh = Math.max(1, Math.round(r.h / cell));
  let src = newCanvas(r.w, r.h);
  src.getContext('2d').drawImage(base, -r.x, -r.y);
  // Giảm từng nửa để mỗi ô là trung bình của cả vùng
  while (src.width / 2 > sw || src.height / 2 > sh) {
    const next = newCanvas(Math.max(sw, src.width / 2), Math.max(sh, src.height / 2));
    next.getContext('2d').drawImage(src, 0, 0, next.width, next.height);
    src = next;
  }
  const small = newCanvas(sw, sh);
  small.getContext('2d').drawImage(src, 0, 0, sw, sh);
  const out = newCanvas(r.w, r.h);
  const ctx = out.getContext('2d');
  ctx.imageSmoothingEnabled = s.mode === 'blur';
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(small, 0, 0, r.w, r.h);
  if (cache.size > 60) cache.clear();
  cache.set(key, out);
  return out;
}

function drawBlur(ctx, base, s) {
  if (s.w < 1 || s.h < 1) return;
  if (s.mode === 'solid') {
    ctx.fillStyle = '#1b1d21';
    ctx.fillRect(s.x, s.y, s.w, s.h);
    return;
  }
  const r = roundRect(s);
  ctx.save();
  ctx.imageSmoothingEnabled = s.mode === 'blur';
  ctx.drawImage(blurPatch(base, s), r.x, r.y);
  ctx.restore();
}

function drawSpotlights(ctx, list, area, unit) {
  const layer = newCanvas(ctx.canvas.width, ctx.canvas.height);
  const l = layer.getContext('2d');
  l.setTransform(ctx.getTransform());
  l.fillStyle = 'rgba(0,0,0,.62)';
  l.fillRect(area.x, area.y, area.w, area.h);
  l.globalCompositeOperation = 'destination-out';
  l.fillStyle = '#000';
  for (const s of list) {
    l.beginPath();
    l.roundRect(s.x, s.y, s.w, s.h, Math.min(8 * unit, s.w / 2, s.h / 2));
    l.fill();
  }
  ctx.save();
  ctx.resetTransform();
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
}

function drawArrow(ctx, s) {
  const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  if (len < 1) return;
  const head = Math.min(len, Math.max(s.width * 4.2, 6));
  const half = head * 0.5;
  const w = s.width / 2;
  ctx.save();
  ctx.translate(s.x1, s.y1);
  ctx.rotate(Math.atan2(s.y2 - s.y1, s.x2 - s.x1));
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1, s.width * 0.3);
  ctx.beginPath();
  ctx.moveTo(0, -w * 0.45);
  ctx.lineTo(len - head * 0.86, -w);
  ctx.lineTo(len - head, -half);
  ctx.lineTo(len, 0);
  ctx.lineTo(len - head, half);
  ctx.lineTo(len - head * 0.86, w);
  ctx.lineTo(0, w * 0.45);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawPath(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(...pts[0]);
  if (pts.length === 1) ctx.lineTo(pts[0][0] + 0.01, pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    ctx.quadraticCurveTo(...pts[i], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
  }
  if (pts.length > 1) ctx.lineTo(...pts[pts.length - 1]);
  ctx.stroke();
}

function drawText(ctx, s) {
  const pad = textPad(s);
  if (s.textStyle === 'box') {
    ctx.beginPath();
    ctx.roundRect(s.x, s.y, s.w, s.h, s.size * 0.25);
    ctx.fill();
    ctx.fillStyle = contrast(s.color);
  }
  ctx.font = textFont(s.size);
  ctx.textBaseline = 'alphabetic';
  const m = ctx.measureText('Mg');
  const lh = s.size * LINE_HEIGHT;
  const ascent = m.fontBoundingBoxAscent;
  const first = s.y + pad + (lh - ascent - m.fontBoundingBoxDescent) / 2 + ascent;
  s.text.split('\n').forEach((line, i) => {
    if (s.textStyle === 'outline') {
      ctx.strokeStyle = contrast(s.color);
      ctx.lineWidth = Math.max(2, s.size * 0.18);
      ctx.lineJoin = 'round';
      ctx.strokeText(line, s.x + pad, first + i * lh);
    }
    ctx.fillText(line, s.x + pad, first + i * lh);
  });
}

function drawStep(ctx, s, number) {
  ctx.beginPath();
  ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = contrast(s.color);
  ctx.lineWidth = Math.max(1.5, s.size * 0.12);
  ctx.stroke();
  ctx.fillStyle = contrast(s.color);
  ctx.font = textFont(s.size * (number > 99 ? 0.8 : 1.1));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(number), s.x, s.y + s.size * 0.06);
}

function drawShape(ctx, s, shapes) {
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = s.color ?? '#000';
  ctx.lineWidth = s.width ?? 1;
  ctx.lineCap = ctx.lineJoin = 'round';
  switch (s.type) {
    case 'arrow': drawArrow(ctx, s); break;
    case 'line':
      ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke();
      break;
    case 'rect':
      ctx.beginPath(); ctx.roundRect(s.x, s.y, s.w, s.h, Math.min(s.width, s.w / 2, s.h / 2));
      if (s.fill) ctx.fill();
      ctx.stroke();
      break;
    case 'ellipse':
      ctx.beginPath(); ctx.ellipse(s.x + s.w / 2, s.y + s.h / 2, s.w / 2, s.h / 2, 0, 0, Math.PI * 2);
      if (s.fill) ctx.fill();
      ctx.stroke();
      break;
    case 'pen': drawPath(ctx, s.pts); break;
    case 'highlight':
      ctx.globalCompositeOperation = s.blend ?? 'multiply';
      if (s.blend === 'screen') ctx.globalAlpha = 0.45;
      drawPath(ctx, s.pts);
      break;
    case 'text': drawText(ctx, s); break;
    case 'step': drawStep(ctx, s, stepNumber(shapes, s.id)); break;
  }
  ctx.restore();
}

/** Vẽ ảnh gốc và mọi nét, giới hạn trong area. */
export function drawContent(ctx, base, doc, area, hiddenId) {
  const shapes = doc.shapes;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(base, area.x, area.y, area.w, area.h, area.x, area.y, area.w, area.h);
  for (const s of shapes) if (s.type === 'blur') drawBlur(ctx, base, s);
  const spots = shapes.filter((s) => s.type === 'spotlight');
  if (spots.length) drawSpotlights(ctx, spots, area, doc.unit);
  for (const s of shapes) {
    if (s.type !== 'blur' && s.type !== 'spotlight' && s.id !== hiddenId) drawShape(ctx, s, shapes);
  }
}

/** Vẽ kết quả cuối (cắt, nền, bo góc, đổ bóng). ctx phải đang ở toạ độ ảnh gốc. */
export function drawComposed(ctx, base, doc, hiddenId) {
  const crop = roundRect(doc.crop);
  const b = doc.beauty;
  ctx.save();
  if (b?.on) {
    const pad = b.padding * doc.unit;
    const full = { x: crop.x - pad, y: crop.y - pad, w: crop.w + pad * 2, h: crop.h + pad * 2 };
    const [from, to] = BACKGROUNDS[b.bg] ?? BACKGROUNDS.sunset;
    const gradient = ctx.createLinearGradient(full.x, full.y, full.x + full.w, full.y + full.h);
    gradient.addColorStop(0, from);
    gradient.addColorStop(1, to);
    ctx.fillStyle = gradient;
    ctx.fillRect(full.x, full.y, full.w, full.h);
    const radius = Math.min(b.radius * doc.unit, crop.w / 2, crop.h / 2);
    if (b.shadow > 0) {
      const zoom = ctx.getTransform().a; // bóng đổ không theo phép biến đổi nên phải tự nhân
      ctx.save();
      ctx.beginPath();
      ctx.rect(full.x, full.y, full.w, full.h);
      ctx.clip();
      ctx.shadowColor = `rgba(0,0,0,${0.15 + b.shadow / 220})`;
      ctx.shadowBlur = b.shadow * 0.6 * doc.unit * zoom;
      ctx.shadowOffsetY = b.shadow * 0.2 * doc.unit * zoom;
      // Thụt vào một chút để màu của khối tạo bóng không lộ ra ở mép ảnh
      const inset = Math.min(doc.unit, crop.w / 4, crop.h / 4);
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.roundRect(crop.x + inset, crop.y + inset, crop.w - inset * 2, crop.h - inset * 2, radius);
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.roundRect(crop.x, crop.y, crop.w, crop.h, radius);
  } else {
    ctx.beginPath();
    ctx.rect(crop.x, crop.y, crop.w, crop.h);
  }
  ctx.clip();
  drawContent(ctx, base, doc, crop, hiddenId);
  ctx.restore();
}

export function renderResult(base, doc) {
  const crop = roundRect(doc.crop);
  const size = outputSize(doc);
  const pad = doc.beauty?.on ? doc.beauty.padding * doc.unit : 0;
  const canvas = newCanvas(size.w, size.h);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(size.w / (crop.w + pad * 2), 0, 0, size.h / (crop.h + pad * 2), 0, 0);
  ctx.translate(pad - crop.x, pad - crop.y);
  drawComposed(ctx, base, doc);
  return canvas;
}

/** Nền sáng thì nhân màu, nền tối thì cộng sáng, để vệt highlight luôn thấy được. */
export function highlightBlend(base, s) {
  const r = bounds(s);
  const n = 16;
  const ctx = newCanvas(n, n).getContext('2d', { willReadFrequently: true });
  const pad = s.width / 2;
  ctx.drawImage(base, r.x - pad, r.y - pad, r.w + s.width, r.h + s.width, 0, 0, n, n);
  const { data } = ctx.getImageData(0, 0, n, n);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue; // phần nằm ngoài ảnh
    sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    count++;
  }
  return count && sum / count < 90 ? 'screen' : 'multiply';
}
