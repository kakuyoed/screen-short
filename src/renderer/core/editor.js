import * as M from './model.js';
import {
  drawComposed, drawContent, layoutText, textPad, textFont, LINE_HEIGHT, highlightBlend, contrast, newCanvas,
} from './render.js';

const HANDLE = 5; // nửa cạnh tay nắm, px giao diện
const GRAB = 9; // khoảng bắt được tay nắm
const CURSORS = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', scale: 'nwse-resize', p1: 'move', p2: 'move' };

export const TOOL_KEYS = {
  KeyV: 'select', KeyA: 'arrow', KeyL: 'line', KeyR: 'rect', KeyO: 'ellipse', KeyP: 'pen',
  KeyH: 'highlight', KeyT: 'text', KeyN: 'step', KeyB: 'blur', KeyS: 'spotlight', KeyC: 'crop',
};

/**
 * Trình chỉnh sửa dùng chung.
 * mode 'overlay': ảnh phủ kín màn hình, vùng chọn là doc.crop.
 * mode 'window': xem kết quả trong cửa sổ, có nền và thu phóng.
 */
export class Editor extends EventTarget {
  constructor({ canvas, base, doc, mode, style }) {
    super();
    Object.assign(this, { canvas, base, doc, mode, style: { ...style } });
    this.full = { x: 0, y: 0, w: base.width, h: base.height };
    this.ctx = canvas.getContext('2d');
    this.tool = 'select';
    this.selectedId = null;
    this.draft = null; // nét đang vẽ
    this.drag = null;
    this.editing = null; // ô nhập chữ đang mở
    this.hasCrop = mode === 'window';
    this.locked = false;
    /** Chế độ quét chữ: kéo lần nào cũng là một vùng mới, không vẽ. */
    this.scan = false;
    this.cursor = null;
    this.zoom = 0; // 0 = vừa cửa sổ
    this.pan = { x: 0, y: 0 };
    this.view = { z: 1, x: 0, y: 0 };
    this.undoStack = new M.UndoStack(this.state());

    canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    canvas.addEventListener('pointermove', (e) => this.onMove(e));
    canvas.addEventListener('pointerup', (e) => this.onUp(e));
    canvas.addEventListener('pointercancel', () => this.cancelDrag());
    canvas.addEventListener('dblclick', (e) => this.onDouble(e));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerleave', () => { this.cursor = null; this.draw(); });
    if (mode === 'window') canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  // ------------------------------------------------------------ Trạng thái

  state() {
    const { crop, shapes, beauty, scale } = this.doc;
    return { crop, shapes, beauty, scale };
  }

  emit(name) {
    this.dispatchEvent(new Event(name));
  }

  commit() {
    if (this.undoStack.push(this.state())) this.emit('change');
    this.emit('update');
    this.draw();
  }

  restore(state) {
    if (!state) return;
    this.closeText(false);
    Object.assign(this.doc, state);
    if (!this.selected) this.selectedId = null;
    this.emit('change');
    this.emit('update');
    this.layout();
  }

  undo() { this.restore(this.undoStack.undo()); }
  redo() { this.restore(this.undoStack.redo()); }

  get selected() {
    return this.doc.shapes.find((s) => s.id === this.selectedId) ?? null;
  }

  select(id) {
    if (this.selectedId === id) return;
    this.selectedId = id;
    this.emit('update');
    this.draw();
  }

  setTool(tool) {
    this.closeText(true);
    this.tool = tool;
    if (tool !== 'select') this.selectedId = null;
    this.emit('update');
    this.layout();
    this.updateCursor();
  }

  replace(shape) {
    this.doc.shapes = this.doc.shapes.map((s) => (s.id === shape.id ? shape : s));
  }

  /** Nét đang được chỉnh tuỳ chọn: nét đã chọn, hoặc nét sắp vẽ. */
  get optionType() {
    return this.editing?.shape.type ?? this.selected?.type ?? (M.STYLE_KEYS[this.tool] ? this.tool : null);
  }

  getOption(prop) {
    const type = this.optionType;
    const shape = this.editing?.shape ?? this.selected;
    if (shape) return M.SCALED.has(prop) ? shape[prop] / this.doc.unit : shape[prop];
    return this.style[M.STYLE_KEYS[type][prop]];
  }

  /** Đổi màu, độ dày... cho nét đang chọn và nhớ cho lần sau. */
  setOption(prop, value, final = true) {
    const type = this.optionType;
    this.style[M.STYLE_KEYS[type][prop]] = value;
    const v = M.SCALED.has(prop) ? value * this.doc.unit : value;
    if (this.editing) {
      this.editing.shape[prop] = v;
      this.placeTextarea();
    } else if (this.selected) {
      const next = { ...this.selected, [prop]: v };
      if (type === 'text') layoutText(next);
      this.replace(next);
      if (final) this.commit();
    }
    if (final) this.emit('style');
    this.emit('update');
    this.draw();
  }

  setBeauty(patch, final = true) {
    this.doc.beauty = { ...this.doc.beauty, ...patch };
    this.layout();
    if (final) this.commit();
  }

  setScale(scale) {
    this.doc.scale = Math.max(0.05, Math.min(4, scale));
    this.commit();
  }

  removeSelected() {
    if (!this.selectedId) return;
    this.doc.shapes = this.doc.shapes.filter((s) => s.id !== this.selectedId);
    this.selectedId = null;
    this.commit();
  }

  // ------------------------------------------------------------ Khung nhìn

  resize() {
    this.dpr = window.devicePixelRatio || 1;
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth || !clientHeight) return;
    this.canvas.width = Math.round(clientWidth * this.dpr);
    this.canvas.height = Math.round(clientHeight * this.dpr);
    this.layout();
  }

  get cropping() {
    return this.mode === 'window' && this.tool === 'crop';
  }

  layout() {
    const { width, height } = this.canvas;
    if (this.mode === 'overlay') {
      this.view = { z: width / this.full.w, x: 0, y: 0 };
    } else {
      const pad = !this.cropping && this.doc.beauty?.on ? this.doc.beauty.padding * this.doc.unit : 0;
      const r = this.cropping ? this.full : this.doc.crop;
      const area = { x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 };
      const margin = 28 * this.dpr;
      const fit = Math.min((width - margin * 2) / area.w, (height - margin * 2) / area.h, this.dpr / this.doc.unit);
      const z = this.zoom ? (this.zoom * this.dpr) / this.doc.unit : Math.max(0.02, fit);
      const limit = (size, box) => Math.max(0, (size * z - box) / 2 + margin);
      this.pan.x = Math.max(-limit(area.w, width), Math.min(limit(area.w, width), this.pan.x));
      this.pan.y = Math.max(-limit(area.h, height), Math.min(limit(area.h, height), this.pan.y));
      this.view = {
        z,
        x: Math.round((width - area.w * z) / 2 + this.pan.x - area.x * z),
        y: Math.round((height - area.h * z) / 2 + this.pan.y - area.y * z),
      };
    }
    this.placeTextarea();
    this.emit('layout');
    this.draw();
  }

  get zoomLevel() { return (this.view.z * this.doc.unit) / this.dpr; }

  setZoom(level) {
    this.zoom = level ? Math.max(0.1, Math.min(8, level)) : 0;
    if (!level) this.pan = { x: 0, y: 0 };
    this.layout();
  }

  onWheel(e) {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const before = this.toDoc(e);
      this.setZoom(this.zoomLevel * Math.exp(-e.deltaY * 0.0025));
      const after = this.toDoc(e);
      this.pan.x += (after.x - before.x) * this.view.z;
      this.pan.y += (after.y - before.y) * this.view.z;
    } else {
      this.pan.x -= (e.shiftKey ? e.deltaY : e.deltaX) * this.dpr;
      this.pan.y -= (e.shiftKey ? 0 : e.deltaY) * this.dpr;
    }
    this.layout();
  }

  toDoc(e) {
    const r = this.canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) * this.dpr - this.view.x) / this.view.z,
      y: ((e.clientY - r.top) * this.dpr - this.view.y) / this.view.z,
    };
  }

  /** Toạ độ ảnh -> px giao diện, tính trong canvas. */
  toCss(x, y) {
    return { x: (x * this.view.z + this.view.x) / this.dpr, y: (y * this.view.z + this.view.y) / this.dpr };
  }

  get px() { return this.dpr / this.view.z; } // 1 px giao diện tính theo pixel ảnh

  // ------------------------------------------------------------ Chuột

  handleAt(p) {
    const near = (list) => list.find((h) => Math.abs(h.x - p.x) <= GRAB * this.px && Math.abs(h.y - p.y) <= GRAB * this.px);
    if (this.selected) {
      const h = near(M.handles(this.selected));
      if (h) return { ...h, on: 'shape' };
    }
    const cropActive = this.cropping || (this.mode === 'overlay' && this.hasCrop);
    if (cropActive) {
      const h = near(M.rectHandles(this.doc.crop));
      if (h) return { ...h, on: 'crop' };
    }
    return null;
  }

  onDown(e) {
    if (this.locked) return;
    if (e.button === 2) {
      if (this.drag) this.cancelDrag();
      else if (this.selectedId) this.select(null);
      else this.emit('rightclick');
      return;
    }
    if (e.button !== 0) return;
    if (this.editing) {
      this.closeText(true);
      if (this.tool === 'text') return;
    }
    this.canvas.setPointerCapture(e.pointerId);
    const p = this.toDoc(e);
    const crop = this.doc.crop;

    if (!this.hasCrop || this.scan) {
      this.drag = { kind: 'new-crop', start: p, previous: this.hasCrop ? crop : undefined };
      this.emit('claim');
      return;
    }
    const handle = this.handleAt(p);
    if (handle) {
      this.drag = handle.on === 'shape'
        ? { kind: 'resize', name: handle.name, start: p, origin: this.selected }
        : { kind: 'resize-crop', name: handle.name, start: p, origin: crop };
      return;
    }
    if (this.cropping) {
      this.drag = M.pointInRect(crop, p) && (crop.w < this.full.w || crop.h < this.full.h)
        ? { kind: 'move-crop', start: p, origin: crop }
        : { kind: 'new-crop', start: p, previous: crop };
      return;
    }
    // Nét vừa vẽ vẫn đang được chọn: kéo được luôn, không cần đổi công cụ
    if (this.selected && M.hit(this.selected, p, 4 * this.px)) {
      this.drag = { kind: 'move', start: p, origin: this.selected };
      return;
    }
    if (this.tool === 'select') {
      const target = M.hitTest(this.doc.shapes, p, 4 * this.px);
      if (target) {
        this.select(target.id);
        this.drag = { kind: 'move', start: p, origin: target };
      } else {
        const hadSelection = this.selectedId;
        this.select(null);
        if (this.mode !== 'overlay' || hadSelection) return;
        if (M.pointInRect(crop, p)) this.drag = { kind: 'move-crop', start: p, origin: crop };
        else if (!this.doc.shapes.length) this.drag = { kind: 'new-crop', start: p, previous: crop };
      }
      return;
    }
    this.select(null);
    if (this.tool === 'text') {
      this.openText(M.createShape('text', p, this.style, this.doc.unit), true);
      return;
    }
    this.draft = M.createShape(this.tool, p, this.style, this.doc.unit);
    if (this.tool === 'highlight') this.draft.blend = highlightBlend(this.base, this.draft);
    this.drag = { kind: 'draw', start: p };
    this.draw();
  }

  onMove(e) {
    const p = this.toDoc(e);
    this.cursor = p;
    const d = this.drag;
    if (!d) {
      this.updateCursor();
      if (!this.hasCrop) this.draw();
      return;
    }
    const dx = p.x - d.start.x;
    const dy = p.y - d.start.y;
    if (Math.hypot(dx, dy) > 2 * this.px) d.moved = true;
    switch (d.kind) {
      case 'new-crop': {
        if (!d.moved) break;
        const q = e.shiftKey ? M.snapSquare(d.start.x, d.start.y, p.x, p.y) : p;
        this.doc.crop = M.clampRect(M.normRect(d.start.x, d.start.y, q.x, q.y), this.full);
        d.active = true;
        break;
      }
      case 'resize-crop':
        this.doc.crop = M.clampRect(M.resizeRect(d.origin, d.name, p, e.shiftKey), this.full);
        break;
      case 'move-crop':
        this.doc.crop = {
          ...d.origin,
          x: Math.max(0, Math.min(this.full.w - d.origin.w, d.origin.x + dx)),
          y: Math.max(0, Math.min(this.full.h - d.origin.h, d.origin.y + dy)),
        };
        break;
      case 'move':
        if (d.moved) this.replace(M.translate(d.origin, dx, dy));
        break;
      case 'resize': {
        const next = M.resizeShape(d.origin, d.name, p, e.shiftKey);
        if (next.type === 'text') layoutText(next);
        this.replace(next);
        break;
      }
      case 'draw': this.extendDraft(e, p); break;
    }
    if (d.kind.includes('crop')) this.emit('layout');
    this.draw();
  }

  extendDraft(e, p) {
    const s = this.draft;
    const { x, y } = this.drag.start;
    if (M.LINE_TYPES.has(s.type)) {
      const q = e.shiftKey ? M.snapLine(x, y, p.x, p.y) : p;
      s.x2 = q.x;
      s.y2 = q.y;
    } else if (M.BOX_TYPES.has(s.type)) {
      const q = e.shiftKey ? M.snapSquare(x, y, p.x, p.y) : p;
      Object.assign(s, M.normRect(x, y, q.x, q.y));
    } else if (M.PATH_TYPES.has(s.type)) {
      if (e.shiftKey) {
        const q = M.snapLine(x, y, p.x, p.y);
        s.pts = [[x, y], [q.x, q.y]];
      } else {
        for (const ev of e.getCoalescedEvents?.() ?? [e]) {
          const q = this.toDoc(ev);
          const [lx, ly] = s.pts[s.pts.length - 1];
          if (Math.hypot(q.x - lx, q.y - ly) >= 1.5 * this.px) s.pts.push([q.x, q.y]);
        }
      }
    } else {
      s.x = p.x;
      s.y = p.y;
    }
  }

  onUp() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.kind === 'draw') {
      const s = this.draft;
      this.draft = null;
      if (!M.isTooSmall(s, this.doc.unit)) {
        if (s.type === 'highlight') s.blend = highlightBlend(this.base, s);
        this.doc.shapes = [...this.doc.shapes, s];
        // Vẽ tay thường vẽ liên tiếp nhiều nét gần nhau nên không chọn lại
        this.selectedId = M.PATH_TYPES.has(s.type) ? null : s.id;
      }
      this.commit();
    } else if (d.kind.includes('crop')) {
      this.finishCrop(d);
    } else {
      this.commit();
    }
    this.updateCursor();
  }

  finishCrop(d) {
    const min = 4 * this.doc.unit;
    if (d.kind === 'new-crop' && !d.active) {
      if (d.previous) this.doc.crop = d.previous;
      this.draw();
      return;
    }
    if (this.doc.crop.w < min || this.doc.crop.h < min) {
      this.doc.crop = d.previous ?? d.origin ?? this.full;
      if (!this.hasCrop) { this.draw(); return; }
    } else {
      this.doc.crop = M.roundRect(this.doc.crop);
    }
    const first = !this.hasCrop;
    if (first || this.scan) {
      this.hasCrop = true;
      this.undoStack = new M.UndoStack(this.state());
      this.emit('cropped');
    }
    this.commit();
    this.layout();
  }

  cancelDrag() {
    const d = this.drag;
    this.drag = null;
    this.draft = null;
    if (!d) return;
    if (d.kind.includes('crop')) this.doc.crop = d.origin ?? d.previous ?? this.full;
    else if (d.origin) this.replace(d.origin);
    this.emit('layout');
    this.draw();
  }

  onDouble(e) {
    if (this.locked || !this.hasCrop || this.scan) return;
    const p = this.toDoc(e);
    const target = M.hitTest(this.doc.shapes, p, 4 * this.px);
    if (target?.type === 'text' && !this.editing) this.openText(target, false);
    else if (!target && this.tool === 'select') this.emit('confirm');
    else if (this.cropping) this.setTool('select');
  }

  updateCursor() {
    const p = this.cursor;
    let cursor = 'crosshair';
    if (this.locked) cursor = 'default';
    else if (p && this.hasCrop && !this.scan) {
      const h = this.handleAt(p);
      if (h) cursor = CURSORS[h.name];
      else if (this.selected && M.hit(this.selected, p, 4 * this.px)) cursor = 'move';
      else if (this.cropping) cursor = M.pointInRect(this.doc.crop, p) && this.doc.crop.w < this.full.w ? 'move' : 'crosshair';
      else if (this.tool === 'text') cursor = 'text';
      else if (this.tool === 'select') {
        const over = M.hitTest(this.doc.shapes, p, 4 * this.px);
        const movable = this.mode === 'overlay' && M.pointInRect(this.doc.crop, p);
        cursor = over || movable ? 'move' : this.mode === 'overlay' && !this.doc.shapes.length ? 'crosshair' : 'default';
      }
    }
    this.canvas.style.cursor = cursor;
  }

  // ------------------------------------------------------------ Nhập chữ

  openText(shape, isNew) {
    this.closeText(true);
    const area = document.createElement('textarea');
    area.className = 'text-input';
    area.value = shape.text;
    area.spellcheck = false;
    area.setAttribute('aria-label', 'Nhập chữ');
    this.editing = { shape: { ...shape }, isNew, area };
    area.addEventListener('input', () => {
      this.editing.shape.text = area.value;
      this.placeTextarea();
    });
    area.addEventListener('keydown', (e) => {
      e.stopPropagation();
      const done = e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey));
      if (done && !e.isComposing) { e.preventDefault(); this.closeText(true); }
    });
    this.canvas.parentElement.append(area);
    this.selectedId = null;
    this.placeTextarea();
    this.emit('update');
    this.draw();
    // Chờ xong cú nhấp chuột, nếu không canvas lấy lại tiêu điểm
    setTimeout(() => area.focus());
  }

  placeTextarea() {
    if (!this.editing) return;
    const { shape: s, area } = this.editing;
    layoutText(s);
    const k = this.view.z / this.dpr;
    const at = this.toCss(s.x, s.y);
    const boxed = s.textStyle === 'box';
    Object.assign(area.style, {
      left: `${at.x + this.canvas.offsetLeft}px`,
      top: `${at.y + this.canvas.offsetTop}px`,
      width: `${s.w * k + s.size * k * 0.6}px`,
      height: `${s.h * k}px`,
      padding: `${textPad(s) * k}px`,
      font: textFont(s.size * k),
      lineHeight: `${s.size * LINE_HEIGHT * k}px`,
      color: boxed ? contrast(s.color) : s.color,
      background: boxed ? s.color : 'transparent',
      borderRadius: `${s.size * 0.25 * k}px`,
    });
  }

  closeText(keep) {
    if (!this.editing) return;
    const { shape, isNew, area } = this.editing;
    this.editing = null;
    area.remove();
    if (keep) {
      const empty = !shape.text.trim();
      if (empty) this.doc.shapes = this.doc.shapes.filter((s) => s.id !== shape.id);
      else if (isNew) this.doc.shapes = [...this.doc.shapes, layoutText(shape)];
      else this.replace(layoutText(shape));
      this.selectedId = empty ? null : shape.id;
      this.commit();
    }
    this.emit('update');
    this.draw();
  }

  // ------------------------------------------------------------ Bàn phím

  /** Trả về true nếu đã xử lý phím. */
  handleKey(e) {
    if (!this.hasCrop || this.drag) return false;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.code === 'KeyZ') { if (e.shiftKey) this.redo(); else this.undo(); return true; }
    if (mod && e.code === 'KeyY') { this.redo(); return true; }
    if (mod || e.altKey) return false;
    if (e.key === 'Delete' || e.key === 'Backspace') { this.removeSelected(); return true; }
    if (e.key === 'Escape' && this.selectedId) { this.select(null); return true; }
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (arrow) {
      const [dx, dy] = arrow.map((v) => v * (e.shiftKey ? 10 : 1));
      if (this.selected) this.replace(M.translate(this.selected, dx, dy));
      else if (this.mode === 'overlay') {
        const c = this.doc.crop;
        this.doc.crop = {
          ...c,
          x: Math.max(0, Math.min(this.full.w - c.w, c.x + dx)),
          y: Math.max(0, Math.min(this.full.h - c.h, c.y + dy)),
        };
        this.emit('layout');
      } else return false;
      this.commit();
      return true;
    }
    const tool = TOOL_KEYS[e.code];
    if (tool && !e.shiftKey && !(tool === 'crop' && this.mode === 'overlay')) { this.setTool(tool); return true; }
    return false;
  }

  // ------------------------------------------------------------ Vẽ

  draw() {
    this.frame ??= requestAnimationFrame(() => {
      this.frame = null;
      this.paint();
    });
  }

  paint() {
    const { ctx, canvas, view } = this;
    const doc = this.draft ? { ...this.doc, shapes: [...this.doc.shapes, this.draft] } : this.doc;
    const hidden = this.editing?.shape.id;
    ctx.resetTransform();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(view.z, 0, 0, view.z, view.x, view.y);

    if (this.mode === 'overlay' || this.cropping) {
      const selecting = this.hasCrop || this.drag?.active;
      ctx.drawImage(this.base, 0, 0);
      ctx.fillStyle = 'rgba(0,0,0,.5)';
      if (this.mode === 'overlay' && !selecting) ctx.fillStyle = this.locked ? 'rgba(0,0,0,.5)' : 'rgba(0,0,0,.28)';
      ctx.fillRect(0, 0, this.full.w, this.full.h);
      if (selecting && doc.crop.w > 0 && doc.crop.h > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(doc.crop.x, doc.crop.y, doc.crop.w, doc.crop.h);
        ctx.clip();
        drawContent(ctx, this.base, doc, doc.crop, hidden);
        ctx.restore();
        this.drawFrame(doc.crop, !this.scan);
      }
    } else {
      drawComposed(ctx, this.base, doc, hidden);
    }

    if (this.selected && !this.editing) {
      const s = this.selected;
      if (s.type === 'text' || s.type === 'step' || M.PATH_TYPES.has(s.type)) this.drawFrame(M.bounds(s), false);
      M.handles(s).forEach((h) => this.drawHandle(h));
    }
    if (this.mode === 'overlay' && !this.locked && this.cursor && (!this.hasCrop || this.drag?.kind.includes('crop'))) this.drawLoupe();
  }

  drawFrame(r, withHandles) {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3 * this.px;
    ctx.globalAlpha = 0.7;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#0b84ff';
    ctx.lineWidth = 1.5 * this.px;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.restore();
    if (withHandles) M.rectHandles(r).forEach((h) => this.drawHandle(h));
  }

  drawHandle(h) {
    const { ctx } = this;
    const size = HANDLE * this.px;
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#0b84ff';
    ctx.lineWidth = 1.5 * this.px;
    ctx.beginPath();
    ctx.arc(h.x, h.y, size, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  /** Kính lúp cạnh con trỏ, kèm màu của điểm ảnh ở giữa. */
  drawLoupe() {
    const { ctx, dpr } = this;
    const px = Math.floor(this.cursor.x);
    const py = Math.floor(this.cursor.y);
    if (px < 0 || py < 0 || px >= this.full.w || py >= this.full.h) return;
    const cells = 15;
    const cell = 8 * dpr;
    const size = cells * cell;
    const label = 24 * dpr;
    const gap = 18 * dpr;
    const cx = this.cursor.x * this.view.z;
    const cy = this.cursor.y * this.view.z;
    const x = cx + gap + size > this.canvas.width ? cx - gap - size : cx + gap;
    const y = cy + gap + size + label > this.canvas.height ? cy - gap - size - label : cy + gap;
    ctx.save();
    ctx.resetTransform();
    ctx.beginPath();
    ctx.roundRect(x, y, size, size + label, 8 * dpr);
    ctx.fillStyle = '#1b1d21';
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.imageSmoothingEnabled = false;
    const half = (cells - 1) / 2;
    ctx.drawImage(this.base, px - half, py - half, cells, cells, x, y, size, size);
    ctx.restore();
    ctx.strokeStyle = '#0b84ff';
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeRect(x + half * cell, y + half * cell, cell, cell);
    ctx.beginPath();
    ctx.roundRect(x, y, size, size + label, 8 * dpr);
    ctx.strokeStyle = 'rgba(255,255,255,.55)';
    ctx.lineWidth = dpr;
    ctx.stroke();
    this.probe ??= newCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    this.probe.drawImage(this.base, -px, -py);
    const [r, g, b] = this.probe.getImageData(0, 0, 1, 1).data;
    const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    ctx.fillStyle = hex;
    ctx.fillRect(x + 8 * dpr, y + size + 7 * dpr, 10 * dpr, 10 * dpr);
    ctx.fillStyle = '#fff';
    ctx.font = `${11 * dpr}px "Segoe UI", system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.fillText(hex, x + 24 * dpr, y + size + label / 2);
    ctx.restore();
  }
}
