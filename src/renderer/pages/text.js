const { api } = window;
const $ = (id) => document.getElementById(id);

$('join').onclick = () => {
  $('text').value = $('text').value.split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, ' ').trim()).join('\n\n');
};
$('copy').onclick = async () => {
  await api.copyText($('text').value);
  api.closeWindow();
};
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') api.closeWindow();
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('copy').click();
});

$('join').disabled = $('copy').disabled = true;
try {
  await api.init();
  const { text, confidence } = await api.recognize();
  if (text) {
    $('text').value = text;
    $('text').disabled = $('join').disabled = $('copy').disabled = false;
    $('text').focus();
    await api.copyText(text);
    $('status').textContent = confidence < 70
      ? 'Đã copy, nhưng ảnh khó đọc nên có thể sai. Bạn kiểm tra lại nhé.'
      : 'Đã copy. Cần sửa thì sửa ở đây rồi copy lại.';
  } else {
    $('status').textContent = 'Không thấy chữ nào. Thử khoanh vùng sát chữ hơn hoặc phóng to trước khi chụp.';
  }
} catch (err) {
  $('status').textContent = `Không đọc được chữ: ${err.message}`;
}
document.body.dataset.ready = 'true';
