import tesseract from '../vendor/tesseract.esm.min.js';

const vendor = new URL('../vendor/', import.meta.url).href;
let ready = null;

/** Nạp sẵn bộ đọc chữ để lúc cần là đọc ngay. Đóng cửa sổ là trả lại hết bộ nhớ. */
export function warmUp() {
  ready ??= tesseract.createWorker('vie+eng', 1, {
    workerPath: `${vendor}worker.min.js`,
    corePath: `${vendor}tesseract-core-simd-lstm.wasm.js`,
    langPath: vendor.replace(/\/$/, ''),
    workerBlobURL: false,
    cacheMethod: 'none',
    errorHandler: (err) => console.error('OCR:', err),
  }).catch((err) => {
    ready = null; // lần sau thử nạp lại
    throw err;
  });
  return ready;
}

export async function recognize(png) {
  const worker = await warmUp();
  const { data } = await worker.recognize(new Blob([png], { type: 'image/png' }));
  return { text: data.text.trim(), unsure: data.confidence < 70 };
}

/** Bỏ xuống dòng giữa câu, giữ khoảng cách đoạn. */
export const joinLines = (text) => text.split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, ' ').trim()).join('\n\n');
