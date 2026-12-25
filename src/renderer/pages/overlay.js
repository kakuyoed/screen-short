import { Editor } from '../core/editor.js';
import { clampRect, emptyDoc, roundRect } from '../core/model.js';
import { newCanvas } from '../core/render.js';
import { createToolbar, iconButton, el } from '../core/toolbar.js';
import { encode, saveCanvas, addToHistory, cropBase, prepareForOcr, renderResult } from '../core/output.js';

const { api } = window;
const $ = (id) => document.getElementById(id);
const init = await api.init();
const { settings, mode } = init;

/** Ảnh từ hệ thống là BGRA, canvas cần RGBA. */
function toCanvas({ bitmap, width, height }) {
  const image = new ImageData(width, height);
  const src = new Uint32Array(bitmap.buffer.slice(bitmap.byteOffset, bitmap.byteOffset + bitmap.byteLength));
  const dst = new Uint32Array(image.data.buffer);
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    dst[i] = 0xff000000 | (v & 0xff00) | ((v >> 16) & 0xff) | ((v & 0xff) << 16);
  }
  const canvas = newCanvas(width, height);
  canvas.getContext('2d').putImageData(image, 0, 0);
  return canvas;
}

const base = toCanvas(init);
const unit = init.width / init.displayWidth;
const editor = new Editor({ canvas: $('canvas'), base, doc: emptyDoc(base.width, base.height, unit), mode: 'overlay', style: settings.style });
let busy = false;

const mod = api.platform === 'darwin' ? '⌘' : 'Ctrl+';
const toolbar = createToolbar(editor, ['select', 'arrow', 'rect', 'ellipse', 'line', 'pen', 'highlight', 'text', 'step', 'blur', 'spotlight']);
const actions = el('div', { className: 'row' },
  el('span', { className: 'sep' }),
  iconButton('ocr', 'Lấy chữ trong ảnh', `${mod}E`, () => finish('ocr')),
  iconButton('expand', 'Mở cửa sổ sửa: cắt, đổi kích thước, làm đẹp', `${mod}O`, () => finish('edit')),
  iconButton('save', 'Lưu, giữ Shift để chọn chỗ lưu', `${mod}S`, (e) => finish(e.shiftKey ? 'saveAs' : 'save')),
  iconButton('close', 'Hủy', 'Esc', cancel),
  el('button', { type: 'button', className: 'btn primary', title: 'Copy (Enter)', onclick: () => finish('copy') }, 'Copy'));
$('bar').append(el('div', { className: 'row' }, toolbar.toolRow, actions), toolbar.options);

function cancel() {
  if (busy) return;
  busy = true;
  api.overlayDone();
}

async function finish(action) {
  if (busy || !editor.hasCrop) return;
  busy = true;
  editor.closeText(true);
  const { doc } = editor;
  const crop = roundRect(doc.crop);
  const region = { x: crop.x / unit, y: crop.y / unit, width: crop.w / unit, height: crop.h / unit };
  const done = { region, toast: action !== 'ocr' && action !== 'edit' };
  try {
    await api.overlayHide();
    const quick = mode === 'ocr' && !doc.shapes.length;
    if (action === 'ocr') done.text = await prepareForOcr(cropBase(base, doc), unit);
    if (!(action === 'ocr' && quick)) {
      const result = renderResult(base, doc);
      const png = await encode(result, 'png');
      const opts = { settings, unit };
      // Ghi lịch sử trước: copy hay lưu có lỗi thì ảnh vẫn còn
      const stored = addToHistory(base, doc, result, png);
      const copying = action === 'copy' || (settings.copyOnSave && action.startsWith('save')) ? api.copyImage(png) : null;
      done.historyId = await stored;
      await copying;
      if (action === 'save' || action === 'saveAs') done.savedPath = await saveCanvas(result, { ...opts, ask: action === 'saveAs' });
      if (action === 'copy' && settings.saveOnCopy) done.savedPath = await saveCanvas(result, opts);
      if (action === 'edit') done.edit = true;
    }
  } catch (err) {
    api.reportError('Không xử lý được ảnh.', err.message);
  }
  api.overlayDone(done);
}

// ---------------------------------------------------------------- Vị trí thanh công cụ

function place() {
  const show = editor.hasCrop && !editor.locked;
  const dragging = editor.drag?.kind.includes('crop');
  const sizing = show || editor.drag?.active;
  $('size').hidden = !sizing;
  $('bar').hidden = !show || Boolean(dragging);
  if (!sizing) return;
  const { crop } = editor.doc;
  const a = editor.toCss(crop.x, crop.y);
  const b = editor.toCss(crop.x + crop.w, crop.y + crop.h);
  $('size').textContent = `${Math.round(crop.w)} × ${Math.round(crop.h)}`;
  const labelY = a.y - 28 > 4 ? a.y - 28 : a.y + 8;
  $('size').style.left = `${Math.max(4, a.y - 28 > 4 ? a.x : a.x + 8)}px`;
  $('size').style.top = `${labelY}px`;
  if ($('bar').hidden) return;
  const bar = $('bar').getBoundingClientRect();
  const gap = 12;
  const left = Math.max(8, Math.min(window.innerWidth - bar.width - 8, b.x - bar.width));
  // Ưu tiên dưới vùng chọn, rồi phía trên, cuối cùng là bên trong
  let top = b.y + gap;
  if (top + bar.height > window.innerHeight - 8) top = a.y - bar.height - gap;
  if (top < 8) top = Math.min(b.y, window.innerHeight) - bar.height - gap;
  $('bar').style.left = `${left}px`;
  $('bar').style.top = `${Math.max(8, top)}px`;
}

editor.addEventListener('layout', place);
editor.addEventListener('update', place);
editor.addEventListener('claim', () => { $('hint').hidden = true; api.overlayClaim(); });
editor.addEventListener('rightclick', cancel);
editor.addEventListener('confirm', () => finish('copy'));
editor.addEventListener('style', () => api.settingsSet({ style: editor.style }));
editor.addEventListener('cropped', () => {
  if (mode === 'ocr') finish('ocr');
  else toolbar.refresh();
});
$('canvas').addEventListener('pointerup', () => requestAnimationFrame(place));

api.onOverlayLocked(() => {
  editor.locked = true;
  $('hint').hidden = true;
  editor.updateCursor();
  editor.draw();
});

window.addEventListener('keydown', (e) => {
  if (busy) return;
  const ctrl = e.ctrlKey || e.metaKey;
  if (editor.drag) {
    if (e.key === 'Escape') editor.cancelDrag();
    return;
  }
  const combo = ctrl && { KeyC: 'copy', KeyS: e.shiftKey ? 'saveAs' : 'save', KeyE: 'ocr', KeyO: 'edit' }[e.code];
  if (combo) { e.preventDefault(); finish(combo); return; }
  if (e.key === 'Enter' && !e.target.closest('button')) { e.preventDefault(); finish('copy'); return; }
  if (e.target.matches('input[type=range]') && e.key.startsWith('Arrow')) return;
  if (editor.handleKey(e)) { e.preventDefault(); return; }
  if (e.key === 'Escape') cancel();
});

// ---------------------------------------------------------------- Khởi động

editor.locked = Boolean(init.locked);
if (init.region) {
  const { x, y, width, height } = init.region;
  editor.doc.crop = clampRect(roundRect({ x: x * unit, y: y * unit, w: width * unit, h: height * unit }), editor.full);
  editor.finishCrop({ kind: 'move-crop' });
} else if (!editor.locked) {
  $('hint').textContent = mode === 'ocr' ? 'Khoanh vùng có chữ cần lấy' : 'Kéo để chọn vùng. Esc để hủy';
  $('hint').hidden = false;
}
editor.updateCursor();
toolbar.refresh();
place();
editor.paint();
document.body.dataset.ready = 'true';
await api.overlayPainted();
