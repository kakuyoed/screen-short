import { api } from '../core/api.js';
import { decode, saveCanvas } from '../core/output.js';

const $ = (id) => document.getElementById(id);
const { historyId, savedPath, settings } = await api.init();
let saved = Boolean(savedPath);

$('img').src = URL.createObjectURL(new Blob([await api.historyThumb(historyId)], { type: 'image/png' }));
$('status').textContent = saved ? 'Đã lưu. Kéo ảnh để thả vào app khác.' : 'Đã copy. Kéo ảnh để thả vào app khác.';
if (saved) $('save').textContent = 'Mở thư mục';

$('edit').onclick = async () => { await api.historyEdit(historyId); api.closeWindow(); };
$('close').onclick = () => api.closeWindow();
$('save').onclick = async () => {
  if (saved) { api.revealFile(); return; }
  $('save').disabled = true;
  try {
    const { bytes, doc, meta } = await api.historyResult(historyId);
    await saveCanvas(await decode(bytes), { settings, unit: doc.unit, name: meta.name });
    $('status').textContent = 'Đã lưu vào thư mục ảnh.';
  } catch (err) {
    $('status').textContent = `Không lưu được: ${err.message}`;
    $('save').disabled = false;
  }
};
$('preview').addEventListener('dragstart', (e) => { e.preventDefault(); api.startDrag(historyId); });

// Tự ẩn, nhưng không ẩn khi đang rê chuột vào
let timer;
const arm = () => { timer = setTimeout(() => api.closeWindow(), 6000); };
document.body.addEventListener('mouseenter', () => clearTimeout(timer));
document.body.addEventListener('mouseleave', arm);
arm();
await $('img').decode().catch(() => {});
await api.ready();
