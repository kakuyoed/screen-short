import { api } from '../core/api.js';
import { joinLines, recognize } from '../core/ocr.js';

const $ = (id) => document.getElementById(id);

$('join').onclick = () => { $('text').value = joinLines($('text').value); };
$('copy').onclick = async () => {
  await api.copyText($('text').value);
  api.closeWindow();
};
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') api.closeWindow();
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('copy').click();
});

$('join').disabled = $('copy').disabled = true;
await api.init();
await api.ready();
try {
  const { text, unsure } = await recognize(await api.windowBlob());
  if (text) {
    $('text').value = text;
    $('text').disabled = $('join').disabled = $('copy').disabled = false;
    $('text').focus();
    await api.copyText(text);
    await api.textFound(text);
    $('status').textContent = unsure
      ? 'Đã copy, nhưng ảnh khó đọc nên có thể sai. Bạn kiểm tra lại nhé.'
      : 'Đã copy. Cần sửa thì sửa ở đây rồi copy lại.';
  } else {
    $('status').textContent = 'Không thấy chữ nào. Thử khoanh vùng sát chữ hơn hoặc phóng to trước khi chụp.';
  }
} catch (err) {
  $('status').textContent = `Không đọc được chữ: ${err?.message ?? err}`;
}
document.body.dataset.done = 'true';
