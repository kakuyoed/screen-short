import { api } from '../core/api.js';
import tesseract from '../vendor/tesseract.esm.min.js';

const $ = (id) => document.getElementById(id);
const vendor = new URL('../vendor/', import.meta.url).href;

/** Đọc chữ ngay trong cửa sổ này. Đóng cửa sổ là trả lại hết bộ nhớ. */
async function recognize(png) {
  const worker = await tesseract.createWorker('vie+eng', 1, {
    workerPath: `${vendor}worker.min.js`,
    corePath: `${vendor}tesseract-core-simd-lstm.wasm.js`,
    langPath: vendor.replace(/\/$/, ''),
    workerBlobURL: false,
    cacheMethod: 'none',
    errorHandler: (err) => console.error('OCR:', err),
  });
  try {
    const { data } = await worker.recognize(new Blob([png], { type: 'image/png' }));
    return { text: data.text.trim(), confidence: data.confidence };
  } finally {
    await worker.terminate();
  }
}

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
await api.init();
await api.ready();
try {
  const { text, confidence } = await recognize(await api.windowBlob());
  if (text) {
    $('text').value = text;
    $('text').disabled = $('join').disabled = $('copy').disabled = false;
    $('text').focus();
    await api.copyText(text);
    await api.textFound(text);
    $('status').textContent = confidence < 70
      ? 'Đã copy, nhưng ảnh khó đọc nên có thể sai. Bạn kiểm tra lại nhé.'
      : 'Đã copy. Cần sửa thì sửa ở đây rồi copy lại.';
  } else {
    $('status').textContent = 'Không thấy chữ nào. Thử khoanh vùng sát chữ hơn hoặc phóng to trước khi chụp.';
  }
} catch (err) {
  $('status').textContent = `Không đọc được chữ: ${err?.message ?? err}`;
}
document.body.dataset.done = 'true';
