import { el, iconButton } from '../core/toolbar.js';
import { decode, saveCanvas } from '../core/output.js';

const { api } = window;
const $ = (id) => document.getElementById(id);
const time = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
let items = [];
let urls = [];

// Chỉ tải ảnh khi cuộn tới
const lazy = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    lazy.unobserve(target);
    api.historyThumb(target.dataset.id).then((bytes) => {
      const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
      urls.push(url);
      target.src = url;
    }).catch(() => { target.alt = 'Không đọc được ảnh'; });
  }
}, { rootMargin: '200px' });

const guard = (fn) => () => fn().catch((err) => api.reportError('Không xử lý được ảnh.', err.message));

function card(item) {
  const img = el('img', { alt: item.name, draggable: false });
  img.dataset.id = item.id;
  lazy.observe(img);
  const pic = el('button', { type: 'button', className: 'pic', draggable: true, title: 'Bấm để sửa, kéo để thả sang app khác', onclick: () => api.historyEdit(item.id) }, img);
  pic.addEventListener('dragstart', (e) => { e.preventDefault(); api.startDrag(item.id); });
  return el('article', { className: 'item' }, pic,
    el('div', { className: 'info' },
      el('div', { className: 'name', title: item.name }, item.name),
      el('div', { className: 'meta' }, `${time.format(item.createdAt)}, ${item.width} × ${item.height}`)),
    el('div', { className: 'buttons' },
      iconButton('edit', 'Sửa', '', () => api.historyEdit(item.id)),
      iconButton('copy', 'Copy', '', guard(async () => { await api.copyImage((await api.historyResult(item.id)).bytes); })),
      iconButton('save', 'Lưu thành file', '', guard(async () => {
        const { bytes, doc } = await api.historyResult(item.id);
        const { settings } = await api.settingsGet();
        await saveCanvas(await decode(bytes), { ask: true, name: item.name, settings, unit: doc.unit });
      })),
      iconButton('trash', 'Xóa', '', guard(() => api.historyRemove([item.id])))));
}

function show() {
  const words = fold($('search').value).split(/\s+/).filter(Boolean);
  const found = items.filter((i) => { const t = fold(`${i.name} ${i.text ?? ''}`); return words.every((w) => t.includes(w)); });
  lazy.disconnect();
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls = [];
  $('grid').replaceChildren(...found.map(card));
  $('empty').hidden = found.length > 0;
  $('empty').textContent = items.length ? 'Không có ảnh nào khớp.' : 'Chưa có ảnh nào. Ảnh bạn chụp sẽ nằm ở đây để mở lại và sửa tiếp.';
}

async function load() {
  items = await api.historyList();
  show();
  document.body.dataset.ready = 'true';
}

$('search').oninput = show;
$('shoot').onclick = () => api.capture('region');
api.onHistoryChanged(load);
await api.init();
await load();
