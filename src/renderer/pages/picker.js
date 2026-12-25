import { el } from '../core/toolbar.js';

const { api } = window;
const $ = (id) => document.getElementById(id);

/** Hỏi hệ thống kích thước thật của cửa sổ để chụp đúng độ nét. */
async function nativeSize(id) {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxWidth: 16384, maxHeight: 16384 } },
    });
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    await Promise.race([video.play(), new Promise((_, no) => { setTimeout(no, 2000); })]);
    const size = { width: video.videoWidth, height: video.videoHeight };
    stream.getTracks().forEach((t) => t.stop());
    return size;
  } catch (err) {
    console.warn('Không đọc được kích thước cửa sổ:', err.name, err.message);
    return null;
  }
}

async function pick(win, button) {
  document.querySelectorAll('.win').forEach((b) => { b.disabled = true; });
  $('status').textContent = `Đang chụp ${win.name}…`;
  if (await api.windowsPick(win.id, await nativeSize(win.id))) return;
  button.remove();
  document.querySelectorAll('.win').forEach((b) => { b.disabled = false; });
  $('status').textContent = 'Cửa sổ đó đã đóng hoặc đang thu nhỏ. Bạn chọn cửa sổ khác nhé.';
}

async function load() {
  $('status').textContent = 'Đang tìm cửa sổ…';
  const list = await api.windowsList();
  $('grid').replaceChildren(...list.map((w) => {
    const button = el('button', { type: 'button', className: 'win', title: w.name },
      el('img', { src: w.thumb, alt: '' }), el('span', {}, w.name || 'Không có tên'));
    button.onclick = () => pick(w, button);
    return button;
  }));
  $('status').textContent = list.length ? 'Cửa sổ đang thu nhỏ sẽ không hiện ở đây.' : 'Không thấy cửa sổ nào đang mở. Mở cửa sổ cần chụp rồi bấm Tải lại.';
  document.body.dataset.ready = 'true';
}

$('reload').onclick = load;
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') api.closeWindow(); });
await api.init();
await load();
