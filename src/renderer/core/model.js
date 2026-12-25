// Mô hình các nét vẽ. Không đụng tới DOM nên kiểm thử được bằng Node.
// Mọi toạ độ tính bằng pixel thật của ảnh gốc.

export const LINE_TYPES = new Set(['arrow', 'line']);
export const BOX_TYPES = new Set(['rect', 'ellipse', 'blur', 'spotlight']);
export const PATH_TYPES = new Set(['pen', 'highlight']);

let counter = 0;
export const newId = () => `s${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Thuộc tính của nét vẽ -> khoá trong cài đặt đã nhớ. */
export const STYLE_KEYS = {
  arrow: { color: 'color', width: 'width' },
  line: { color: 'color', width: 'width' },
  rect: { color: 'color', width: 'width', fill: 'fill' },
  ellipse: { color: 'color', width: 'width', fill: 'fill' },
  pen: { color: 'color', width: 'width' },
  highlight: { color: 'hlColor', width: 'hlWidth' },
  text: { color: 'color', size: 'fontSize', textStyle: 'textStyle' },
  step: { color: 'color', size: 'stepSize' },
  blur: { mode: 'blurMode', amount: 'blurAmount' },
  spotlight: {},
};
// Các số đo này nhân theo độ nét màn hình để nét vẽ trông như nhau ở mọi máy
export const SCALED = new Set(['width', 'size', 'amount']);

export function createShape(type, p, style, unit) {
  const shape = { id: newId(), type };
  for (const [prop, key] of Object.entries(STYLE_KEYS[type])) {
    shape[prop] = SCALED.has(prop) ? style[key] * unit : style[key];
  }
  if (LINE_TYPES.has(type)) Object.assign(shape, { x1: p.x, y1: p.y, x2: p.x, y2: p.y });
  else if (BOX_TYPES.has(type)) Object.assign(shape, { x: p.x, y: p.y, w: 0, h: 0 });
  else if (PATH_TYPES.has(type)) shape.pts = [[p.x, p.y]];
  else if (type === 'text') Object.assign(shape, { x: p.x, y: p.y, w: 0, h: 0, text: '' });
  else Object.assign(shape, { x: p.x, y: p.y });
  return shape;
}

export function normRect(x1, y1, x2, y2) {
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
}

export function clampRect(r, bounds) {
  const x = Math.max(bounds.x, Math.min(r.x, bounds.x + bounds.w));
  const y = Math.max(bounds.y, Math.min(r.y, bounds.y + bounds.h));
  return {
    x, y,
    w: Math.max(0, Math.min(r.x + r.w, bounds.x + bounds.w) - x),
    h: Math.max(0, Math.min(r.y + r.h, bounds.y + bounds.h) - y),
  };
}

export function roundRect(r) {
  const x = Math.round(r.x);
  const y = Math.round(r.y);
  return { x, y, w: Math.max(1, Math.round(r.x + r.w) - x), h: Math.max(1, Math.round(r.y + r.h) - y) };
}

/** Giữ Shift: đường thẳng bám góc 45°. */
export function snapLine(ax, ay, x, y) {
  const angle = Math.round(Math.atan2(y - ay, x - ax) / (Math.PI / 4)) * (Math.PI / 4);
  // Chiếu lên hướng đã bám để đầu nét vẫn theo con trỏ
  const len = (x - ax) * Math.cos(angle) + (y - ay) * Math.sin(angle);
  return { x: ax + len * Math.cos(angle), y: ay + len * Math.sin(angle) };
}

/** Giữ Shift: khung vuông, hình tròn đều. */
export function snapSquare(ax, ay, x, y) {
  const side = Math.max(Math.abs(x - ax), Math.abs(y - ay));
  return { x: ax + side * (x < ax ? -1 : 1), y: ay + side * (y < ay ? -1 : 1) };
}

export function bounds(s) {
  if (LINE_TYPES.has(s.type)) return normRect(s.x1, s.y1, s.x2, s.y2);
  if (PATH_TYPES.has(s.type)) {
    const xs = s.pts.map((p) => p[0]);
    const ys = s.pts.map((p) => p[1]);
    return normRect(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
  }
  if (s.type === 'step') return { x: s.x - s.size, y: s.y - s.size, w: s.size * 2, h: s.size * 2 };
  return { x: s.x, y: s.y, w: s.w, h: s.h };
}

/** Nét quá nhỏ là do lỡ tay bấm, không giữ lại. */
export function isTooSmall(s, unit) {
  if (LINE_TYPES.has(s.type)) return Math.hypot(s.x2 - s.x1, s.y2 - s.y1) < 4 * unit;
  if (BOX_TYPES.has(s.type)) return s.w < 4 * unit || s.h < 4 * unit;
  if (s.type === 'text') return !s.text.trim();
  return false;
}

export function translate(s, dx, dy) {
  if (LINE_TYPES.has(s.type)) return { ...s, x1: s.x1 + dx, y1: s.y1 + dy, x2: s.x2 + dx, y2: s.y2 + dy };
  if (PATH_TYPES.has(s.type)) return { ...s, pts: s.pts.map(([x, y]) => [x + dx, y + dy]) };
  return { ...s, x: s.x + dx, y: s.y + dy };
}

export function rectHandles(r) {
  const { x, y, w, h } = r;
  return [
    ['nw', x, y], ['n', x + w / 2, y], ['ne', x + w, y], ['e', x + w, y + h / 2],
    ['se', x + w, y + h], ['s', x + w / 2, y + h], ['sw', x, y + h], ['w', x, y + h / 2],
  ].map(([name, hx, hy]) => ({ name, x: hx, y: hy }));
}

export function handles(s) {
  if (LINE_TYPES.has(s.type)) return [{ name: 'p1', x: s.x1, y: s.y1 }, { name: 'p2', x: s.x2, y: s.y2 }];
  if (BOX_TYPES.has(s.type)) return rectHandles(s);
  if (s.type === 'text') return [{ name: 'scale', x: s.x + s.w, y: s.y + s.h }];
  if (s.type === 'step') return [{ name: 'scale', x: s.x + s.size * 0.7071, y: s.y + s.size * 0.7071 }];
  return [];
}

export function resizeRect(r, name, p, square = false) {
  let x1 = r.x; let y1 = r.y; let x2 = r.x + r.w; let y2 = r.y + r.h;
  if (name.includes('w')) x1 = p.x;
  if (name.includes('e')) x2 = p.x;
  if (name.includes('n')) y1 = p.y;
  if (name.includes('s')) y2 = p.y;
  if (square && name.length === 2) {
    const ax = name.includes('w') ? x2 : x1;
    const ay = name.includes('n') ? y2 : y1;
    const q = snapSquare(ax, ay, p.x, p.y);
    return normRect(ax, ay, q.x, q.y);
  }
  return normRect(x1, y1, x2, y2);
}

/** Kéo một tay nắm của nét vẽ. s là trạng thái lúc bắt đầu kéo. */
export function resizeShape(s, name, p, shift) {
  if (LINE_TYPES.has(s.type)) {
    const first = name === 'p1';
    const q = shift ? snapLine(first ? s.x2 : s.x1, first ? s.y2 : s.y1, p.x, p.y) : p;
    return first ? { ...s, x1: q.x, y1: q.y } : { ...s, x2: q.x, y2: q.y };
  }
  if (BOX_TYPES.has(s.type)) return { ...s, ...resizeRect(s, name, p, shift) };
  if (s.type === 'text') {
    const k = Math.max(0.2, (p.y - s.y) / Math.max(1, s.h));
    return { ...s, size: Math.max(6, s.size * k) };
  }
  if (s.type === 'step') return { ...s, size: Math.max(6, Math.hypot(p.x - s.x, p.y - s.y)) };
  return s;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

const inside = (r, p, tol = 0) => p.x >= r.x - tol && p.x <= r.x + r.w + tol && p.y >= r.y - tol && p.y <= r.y + r.h + tol;
export { inside as pointInRect };

export function hit(s, p, tol) {
  if (LINE_TYPES.has(s.type)) return distToSegment(p.x, p.y, s.x1, s.y1, s.x2, s.y2) <= s.width / 2 + tol;
  if (PATH_TYPES.has(s.type)) {
    const reach = s.width / 2 + tol;
    if (s.pts.length === 1) return Math.hypot(p.x - s.pts[0][0], p.y - s.pts[0][1]) <= reach;
    return s.pts.some((a, i) => i > 0 && distToSegment(p.x, p.y, ...s.pts[i - 1], ...a) <= reach);
  }
  if (s.type === 'step') return Math.hypot(p.x - s.x, p.y - s.y) <= s.size + tol;
  if (s.type === 'rect' && !s.fill) {
    const reach = s.width / 2 + tol;
    const inner = { x: s.x + reach, y: s.y + reach, w: s.w - 2 * reach, h: s.h - 2 * reach };
    return inside(s, p, reach) && !(inner.w > 0 && inner.h > 0 && inside(inner, p));
  }
  if (s.type === 'ellipse') {
    const rx = s.w / 2; const ry = s.h / 2;
    const dx = p.x - s.x - rx; const dy = p.y - s.y - ry;
    const reach = (s.fill ? 0 : s.width / 2) + tol;
    const outer = (dx / (rx + reach)) ** 2 + (dy / (ry + reach)) ** 2 <= 1;
    if (s.fill || rx <= reach || ry <= reach) return outer;
    return outer && (dx / (rx - reach)) ** 2 + (dy / (ry - reach)) ** 2 >= 1;
  }
  return inside(s, p, tol);
}

/** Vùng che và đèn rọi nằm dưới, nên các nét khác được ưu tiên khi bấm trúng. */
export function hitTest(shapes, p, tol) {
  const under = (s) => s.type === 'blur' || s.type === 'spotlight';
  for (const layer of [(s) => !under(s), under]) {
    for (let i = shapes.length - 1; i >= 0; i--) if (layer(shapes[i]) && hit(shapes[i], p, tol)) return shapes[i];
  }
  return null;
}

/** Số bước tính theo thứ tự, nên xoá một số thì các số sau tự đánh lại. */
export function stepNumber(shapes, id) {
  return shapes.filter((s) => s.type === 'step').findIndex((s) => s.id === id) + 1;
}

export function emptyDoc(w, h, unit) {
  return { v: 1, unit, crop: { x: 0, y: 0, w, h }, shapes: [], beauty: null, scale: 1 };
}

/** Bản để lưu vào lịch sử: chỉ giữ vùng đã chọn, không giữ phần còn lại của màn hình. */
export function croppedDoc(doc) {
  const crop = roundRect(doc.crop);
  return {
    ...doc,
    crop: { x: 0, y: 0, w: crop.w, h: crop.h },
    shapes: doc.shapes.map((s) => translate(s, -crop.x, -crop.y)),
  };
}

export function outputSize(doc) {
  const crop = roundRect(doc.crop);
  const pad = doc.beauty?.on ? doc.beauty.padding * doc.unit : 0;
  return {
    w: Math.max(1, Math.round((crop.w + pad * 2) * doc.scale)),
    h: Math.max(1, Math.round((crop.h + pad * 2) * doc.scale)),
  };
}

/** Hoàn tác / làm lại dựa trên ảnh chụp trạng thái. */
export class UndoStack {
  constructor(state) {
    this.items = [JSON.stringify(state)];
    this.index = 0;
  }

  push(state) {
    const json = JSON.stringify(state);
    if (json === this.items[this.index]) return false;
    this.items.splice(this.index + 1);
    this.items.push(json);
    if (this.items.length > 200) this.items.shift();
    this.index = this.items.length - 1;
    return true;
  }

  get canUndo() { return this.index > 0; }
  get canRedo() { return this.index < this.items.length - 1; }
  undo() { return this.canUndo ? JSON.parse(this.items[--this.index]) : null; }
  redo() { return this.canRedo ? JSON.parse(this.items[++this.index]) : null; }
}
