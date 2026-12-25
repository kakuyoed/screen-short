import { api } from '../core/api.js';
import { el } from '../core/toolbar.js';

const $ = (id) => document.getElementById(id);

async function pick(win, button) {
  document.querySelectorAll('.win').forEach((b) => { b.disabled = true; });
  $('status').textContent = `Đang chụp ${win.name}…`;
  if (await api.windowsPick(win.id)) return;
  button.remove();
  document.querySelectorAll('.win').forEach((b) => { b.disabled = false; });
  $('status').textContent = 'Cửa sổ đó đã đóng hoặc đang thu nhỏ. Bạn chọn cửa sổ khác nhé.';
}

async function load() {
  $('status').textContent = 'Đang tìm cửa sổ…';
  const list = await api.windowsList();
  $('grid').replaceChildren(...list.map((w) => {
    const button = el('button', { type: 'button', className: 'win', title: w.name },
      el('img', { src: URL.createObjectURL(new Blob([w.thumb], { type: 'image/png' })), alt: '' }), el('span', {}, w.name || 'Không có tên'));
    button.onclick = () => pick(w, button);
    return button;
  }));
  $('status').textContent = list.length ? 'Cửa sổ đang thu nhỏ sẽ không hiện ở đây.' : 'Không thấy cửa sổ nào đang mở. Mở cửa sổ cần chụp rồi bấm Tải lại.';
}

$('reload').onclick = load;
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') api.closeWindow(); });
await api.init();
await load();
await api.ready();
