import { api } from '../core/api.js';
import { Editor } from '../core/editor.js';
import { clampRect, emptyDoc, roundRect } from '../core/model.js';
import { newCanvas } from '../core/render.js';
import { createToolbar, iconButton, el } from '../core/toolbar.js';
import { encode, saveCanvas, addToHistory, cropBase, prepareForOcr, renderResult } from '../core/output.js';
import { joinLines, recognize, warmUp } from '../core/ocr.js';

const $ = (id) => document.getElementById(id);
const init = await api.init();
const { settings, mode } = init;

const base = newCanvas(init.width, init.height);
{
  const { buffer, byteOffset, byteLength } = await api.windowBlob();
  base.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(buffer, byteOffset, byteLength), init.width, init.height), 0, 0);
}
const unit = init.width / init.displayWidth;
const editor = new Editor({ canvas: $('canvas'), base, doc: emptyDoc(base.width, base.height, unit), mode: 'overlay', style: settings.style });
const scanning = mode === 'ocr';
editor.scan = scanning;
let busy = false;

const mod = api.platform === 'darwin' ? '⌘' : 'Ctrl+';
const toolbar = createToolbar(editor, ['select', 'arrow', 'rect', 'ellipse', 'line', 'pen', 'highlight', 'text', 'step', 'blur', 'spotlight']);
const actions = el('div', { className: 'row' },
  el('span', { className: 'sep' }),
  iconButton('ocr', 'Lấy chữ trong ảnh', `${mod}E`, () => readText()),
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
  closeFound();
  const { doc } = editor;
  const crop = roundRect(doc.crop);
  const region = { x: crop.x / unit, y: crop.y / unit, width: crop.w / unit, height: crop.h / unit };
  const done = { region, toast: action !== 'edit' };
  try {
    await api.overlayHide();
    const result = renderResult(base, doc);
    const png = await encode(result, 'png');
    const opts = { settings, unit };
    // Ghi lịch sử trước: copy hay lưu có lỗi thì ảnh vẫn còn
    const stored = addToHistory(base, doc, result, png, read.crop === cropKey() ? read.text : '');
    const copying = action === 'copy' || (settings.copyOnSave && action.startsWith('save')) ? api.copyImage(png) : null;
    done.historyId = await stored;
    await copying;
    if (action === 'save' || action === 'saveAs') done.savedPath = await saveCanvas(result, { ...opts, ask: action === 'saveAs' });
    if (action === 'copy' && settings.saveOnCopy) done.savedPath = await saveCanvas(result, opts);
    if (action === 'edit') done.edit = true;
  } catch (err) {
    api.reportError('Không xử lý được ảnh.', err.message);
  }
  api.overlayDone(done);
}

// ---------------------------------------------------------------- Lấy chữ

const found = $('found');
const cropKey = () => JSON.stringify(roundRect(editor.doc.crop));
let read = { crop: '', text: '' };
let turn = 0; // quét vùng mới thì bỏ kết quả của vùng cũ

function closeFound() {
  turn++;
  found.hidden = true;
  place();
}

/** Đọc chữ trong vùng chọn, hiện kết quả ngay bên cạnh. Màn hình chụp vẫn mở. */
async function readText() {
  if (busy || !editor.hasCrop) return;
  editor.closeText(true);
  const mine = ++turn;
  const crop = cropKey();
  const show = (state, status, text = '') => {
    found.dataset.state = state;
    $('status').textContent = status;
    $('text').value = text;
    $('text').hidden = found.querySelector('footer').hidden = !text;
    found.hidden = false;
    $('text').style.height = 'auto';
    $('text').style.height = `${$('text').scrollHeight + 2}px`;
    place();
  };
  show('reading', 'Đang đọc chữ…');
  try {
    const { text, unsure } = await recognize(await prepareForOcr(cropBase(base, editor.doc), unit));
    if (mine !== turn) return;
    if (!text) {
      show('empty', 'Không thấy chữ nào. Thử quét sát chữ hơn.');
      return;
    }
    await api.copyText(text);
    if (mine !== turn) return;
    read = { crop, text };
    const next = scanning ? ' Quét tiếp chỗ khác, hoặc Esc để đóng.' : '';
    show('done', unsure ? `Đã copy, nhưng chữ khó đọc nên có thể sai.${next}` : `Đã copy.${next}`, text);
  } catch (err) {
    if (mine === turn) show('error', `Không đọc được chữ: ${err?.message ?? err}`);
  }
}

$('join').onclick = () => {
  $('text').value = joinLines($('text').value);
  api.copyText($('text').value);
};
$('take').onclick = async () => {
  await api.copyText($('text').value);
  if (scanning) cancel();
  else closeFound();
};
$('canvas').addEventListener('pointerdown', () => { if (!found.hidden) closeFound(); }, true);
if (scanning) window.addEventListener('pointermove', () => warmUp().catch(() => {}), { once: true });

// ---------------------------------------------------------------- Vị trí thanh công cụ

/** Tránh che chữ ở dòng trên và dòng dưới: nằm bên phải, bên trái, hết chỗ thì ra góc màn hình. */
function placeAside(box, a, b) {
  const { width, height } = box.getBoundingClientRect();
  const gap = 16;
  const lowest = window.innerHeight - height - gap;
  let left = b.x + gap;
  let top = Math.max(gap, Math.min(lowest, a.y));
  if (left + width > window.innerWidth - 8) left = a.x - width - gap;
  if (left < 8) {
    left = window.innerWidth - width - gap;
    top = b.y + gap > lowest && a.y > height + gap * 2 ? gap : lowest;
  }
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
}

/** Ưu tiên dưới vùng chọn, rồi phía trên, cuối cùng là bên trong. */
function placeBeside(box, a, b) {
  const { width, height } = box.getBoundingClientRect();
  const gap = 12;
  let top = b.y + gap;
  if (top + height > window.innerHeight - 8) top = a.y - height - gap;
  if (top < 8) top = Math.min(b.y, window.innerHeight) - height - gap;
  box.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, b.x - width))}px`;
  box.style.top = `${Math.max(8, top)}px`;
}

function place() {
  const show = editor.hasCrop && !editor.locked;
  const dragging = editor.drag?.kind.includes('crop');
  const sizing = show || editor.drag?.active;
  $('size').hidden = !sizing;
  $('bar').hidden = !show || Boolean(dragging) || scanning || !found.hidden;
  if (!sizing) return;
  const { crop } = editor.doc;
  const a = editor.toCss(crop.x, crop.y);
  const b = editor.toCss(crop.x + crop.w, crop.y + crop.h);
  $('size').textContent = `${Math.round(crop.w)} × ${Math.round(crop.h)}`;
  const labelY = a.y - 28 > 4 ? a.y - 28 : a.y + 8;
  $('size').style.left = `${Math.max(4, a.y - 28 > 4 ? a.x : a.x + 8)}px`;
  $('size').style.top = `${labelY}px`;
  if (!$('bar').hidden) placeBeside($('bar'), a, b);
  if (!found.hidden) (scanning ? placeAside : placeBeside)(found, a, b);
}

editor.addEventListener('layout', place);
editor.addEventListener('update', place);
editor.addEventListener('claim', () => { $('hint').hidden = true; if (!scanning) api.overlayClaim(); });
editor.addEventListener('rightclick', cancel);
editor.addEventListener('confirm', () => finish('copy'));
editor.addEventListener('style', () => api.settingsSet({ style: editor.style }));
editor.addEventListener('cropped', () => {
  if (scanning) readText();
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
  if (!found.hidden || scanning) {
    const typing = e.target === $('text');
    if (e.key === 'Escape') { if (scanning) cancel(); else closeFound(); return; }
    if (e.key === 'Enter' && (ctrl || !(typing || e.target.closest('button')))) {
      e.preventDefault();
      if (found.dataset.state === 'done') $('take').click();
      else if (!scanning) closeFound();
      return;
    }
    if (scanning || typing || ['Control', 'Shift', 'Alt', 'Meta', 'Tab'].includes(e.key)) return;
    if (ctrl && e.code === 'KeyC') { api.copyText($('text').value); return; }
    closeFound();
  }
  const combo = ctrl && { KeyC: 'copy', KeyS: e.shiftKey ? 'saveAs' : 'save', KeyO: 'edit' }[e.code];
  if (ctrl && e.code === 'KeyE') { e.preventDefault(); readText(); return; }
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
  $('hint').textContent = scanning ? 'Quét qua chữ cần lấy. Esc để đóng' : 'Kéo để chọn vùng. Esc để hủy';
  $('hint').hidden = false;
}
editor.updateCursor();
toolbar.refresh();
place();
editor.paint();
await api.ready();
