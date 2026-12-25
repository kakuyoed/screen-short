import { Editor } from '../core/editor.js';
import { outputSize } from '../core/model.js';
import { BACKGROUNDS } from '../core/render.js';
import { icon } from '../core/icons.js';
import { createToolbar, iconButton, el } from '../core/toolbar.js';
import { encode, decode, saveCanvas, thumbnail, cropBase, prepareForOcr, renderResult } from '../core/output.js';

const { api } = window;
const $ = (id) => document.getElementById(id);
const { settings, historyId } = await api.init();
const { base: baseBytes, doc, meta } = await api.historyLoad();
const base = await decode(baseBytes);
doc.beauty ??= { ...settings.beauty, on: false };
document.title = `${meta.name} - Sửa ảnh`;

const editor = new Editor({ canvas: $('canvas'), base, doc, mode: 'window', style: settings.style });
const toolbar = createToolbar(editor, ['select', 'crop', 'arrow', 'rect', 'ellipse', 'line', 'pen', 'highlight', 'text', 'step', 'blur', 'spotlight']);
$('tools').append(toolbar.toolRow);
$('options').append(toolbar.options, el('span', { className: 'hint', id: 'tip' }, 'Chọn công cụ để vẽ, hoặc bấm vào nét đã vẽ để sửa'));

// ---------------------------------------------------------------- Lưu thay đổi

let version = 0; // tăng mỗi lần sửa
let stored = 0; // phiên bản đã ghi thành ảnh kết quả
let chain = Promise.resolve();
let docTimer;
let resultTimer;

function flush() {
  clearTimeout(docTimer);
  clearTimeout(resultTimer);
  chain = chain.then(async () => {
    if (stored === version) return;
    const current = version;
    const result = renderResult(base, editor.doc);
    await api.historyUpdate({
      doc: editor.doc, width: result.width, height: result.height,
      result: await encode(result, 'png'), thumb: await encode(thumbnail(result), 'png'),
    });
    stored = current;
  }).catch((err) => status(`Chưa lưu được vào lịch sử: ${err.message}`));
  return chain;
}

editor.addEventListener('change', () => {
  version++;
  clearTimeout(docTimer);
  clearTimeout(resultTimer);
  docTimer = setTimeout(() => api.historyUpdate({ doc: editor.doc }).catch(() => {}), 400);
  resultTimer = setTimeout(flush, 1200);
});
api.onFlush(async () => {
  editor.closeText(true);
  await flush();
  api.closeWindow();
});

// ---------------------------------------------------------------- Lệnh

let statusTimer;
function status(text) {
  $('status').textContent = text;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { $('status').textContent = ''; }, 5000);
}

let busy = false;
const run = (fn) => async (...args) => {
  if (busy) return;
  busy = true;
  editor.closeText(true);
  try {
    // Lấy cài đặt mới nhất phòng khi vừa đổi ở cửa sổ khác
    Object.assign(settings, (await api.settingsGet()).settings);
    await fn(...args);
  } catch (err) {
    api.reportError('Không xử lý được ảnh.', err.message);
  } finally {
    busy = false;
  }
};

const save = run(async (ask) => {
  const result = renderResult(base, editor.doc);
  const path = await saveCanvas(result, { ask, name: ask ? meta.name : undefined, settings, unit: doc.unit });
  if (!path) return;
  if (settings.copyOnSave) await api.copyImage(await encode(result, 'png'));
  status(`Đã lưu ${path}`);
  flush();
});
const copy = run(async () => {
  const result = renderResult(base, editor.doc);
  await api.copyImage(await encode(result, 'png'));
  if (settings.saveOnCopy) await saveCanvas(result, { settings, unit: doc.unit });
  status('Đã copy ảnh');
  flush();
});
const readText = run(async () => { await api.openText(await prepareForOcr(cropBase(base, editor.doc), doc.unit)); });

const mod = api.platform === 'darwin' ? '⌘' : 'Ctrl+';
const dragButton = el('button', { type: 'button', id: 'drag', className: 'btn', draggable: true, title: 'Giữ và kéo ảnh thả sang app khác', html: `${icon('drag')} Kéo ra` });
dragButton.addEventListener('pointerenter', flush);
dragButton.addEventListener('dragstart', (e) => {
  e.preventDefault();
  if (stored === version) api.startDrag(historyId);
  else status('Đang chuẩn bị ảnh, bạn kéo lại nhé');
});
$('actions').append(
  dragButton,
  iconButton('ocr', 'Lấy chữ trong ảnh', `${mod}E`, readText),
  iconButton('save', 'Lưu, giữ Shift để chọn chỗ lưu', `${mod}S`, (e) => save(e.shiftKey)),
  el('button', { type: 'button', className: 'btn primary', title: `${mod}C`, onclick: copy }, 'Copy'));

// ---------------------------------------------------------------- Bảng bên phải

const backgrounds = Object.entries(BACKGROUNDS).map(([id, [from, to]], i) => {
  const b = el('button', { type: 'button', className: 'bg', onclick: () => { editor.setBeauty({ bg: id }); rememberBeauty(); } });
  b.style.background = `linear-gradient(135deg, ${from}, ${to})`;
  b.setAttribute('aria-label', `Nền ${i + 1}`);
  b.dataset.bg = id;
  return b;
});
$('backgrounds').append(...backgrounds);
const rememberBeauty = () => api.settingsSet({ beauty: editor.doc.beauty });
$('beauty').onchange = () => { editor.setBeauty({ on: $('beauty').checked }); rememberBeauty(); };
for (const key of ['padding', 'radius', 'shadow']) {
  $(key).oninput = () => { editor.setBeauty({ [key]: Number($(key).value) }, false); refresh(); };
  $(key).onchange = () => { editor.setBeauty({ [key]: Number($(key).value) }); rememberBeauty(); };
}

const natural = () => outputSize({ ...editor.doc, scale: 1 });
const resizeTo = (axis) => () => {
  const value = Number($(axis === 'w' ? 'width' : 'height').value);
  if (value > 0) editor.setScale(value / natural()[axis]);
  refresh();
};
$('width').onchange = resizeTo('w');
$('height').onchange = resizeTo('h');
const scales = [1, 0.75, 0.5, 0.25].map((k) => {
  const b = el('button', { type: 'button', onclick: () => editor.setScale(k) }, `${k * 100}%`);
  b.dataset.scale = k;
  return b;
});
$('scales').append(...scales);

$('crop-done').onclick = () => editor.setTool('select');
$('crop-all').onclick = () => { editor.doc.crop = { ...editor.full }; editor.commit(); editor.layout(); };
$('zoom').onclick = () => editor.setZoom(0);
$('zoom-in').onclick = () => editor.setZoom(editor.zoomLevel * 1.25);
$('zoom-out').onclick = () => editor.setZoom(editor.zoomLevel / 1.25);

function refresh() {
  const { beauty, scale } = editor.doc;
  $('tip').hidden = Boolean(editor.optionType);
  $('cropbar').hidden = !editor.cropping;
  $('beauty').checked = beauty.on;
  $('beauty-options').inert = !beauty.on;
  backgrounds.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.bg === beauty.bg)));
  for (const key of ['padding', 'radius', 'shadow']) {
    $(key).value = beauty[key];
    $(key).nextElementSibling.value = beauty[key];
  }
  const size = outputSize(editor.doc);
  if (document.activeElement !== $('width')) $('width').value = size.w;
  if (document.activeElement !== $('height')) $('height').value = size.h;
  scales.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.scale) === scale)));
}
editor.addEventListener('update', refresh);
editor.addEventListener('layout', () => { $('zoom').textContent = `${Math.round(editor.zoomLevel * 100)}%`; });
editor.addEventListener('style', () => api.settingsSet({ style: editor.style }));

window.addEventListener('keydown', (e) => {
  const typing = e.target.matches('input:not([type=range]):not([type=checkbox]):not([type=color])');
  if (typing) {
    if (e.key === 'Enter') e.target.blur();
    return;
  }
  const command = (e.ctrlKey || e.metaKey) && {
    KeyC: copy, KeyS: () => save(e.shiftKey), KeyE: readText,
    Digit0: () => editor.setZoom(0), Equal: () => editor.setZoom(editor.zoomLevel * 1.25), Minus: () => editor.setZoom(editor.zoomLevel / 1.25),
  }[e.code];
  if (command) { e.preventDefault(); command(); return; }
  if (e.target.matches('input[type=range]') && e.key.startsWith('Arrow')) return;
  if (editor.cropping && (e.key === 'Enter' || e.key === 'Escape')) { editor.setTool('select'); return; }
  if (editor.handleKey(e)) { e.preventDefault(); return; }
  if (e.key === 'Escape' && editor.tool !== 'select') editor.setTool('select');
});

refresh();
editor.layout();
document.body.dataset.ready = 'true';
