import { api } from './api.js';
import { buildPdf } from './pdf.js';
import { newCanvas, renderResult } from './render.js';
import { croppedDoc, roundRect } from './model.js';

const MIME = { png: 'image/png', jpg: 'image/jpeg' };

export async function encode(canvas, format, quality = 92) {
  let source = canvas;
  if (format === 'jpg') {
    // JPG không có vùng trong suốt nên lót nền trắng
    source = newCanvas(canvas.width, canvas.height);
    const ctx = source.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, source.width, source.height);
    ctx.drawImage(canvas, 0, 0);
  }
  const blob = await new Promise((resolve) => { source.toBlob(resolve, MIME[format], quality / 100); });
  if (!blob || blob.type !== MIME[format]) throw new Error(`Không tạo được ảnh ${format.toUpperCase()}`);
  return new Uint8Array(await blob.arrayBuffer());
}

export function thumbnail(canvas, max = 480) {
  const k = Math.min(1, max / Math.max(canvas.width, canvas.height));
  const out = newCanvas(canvas.width * k, canvas.height * k);
  const ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  return out;
}

/** Lưu ra file. ask: hỏi chỗ lưu. Trả về đường dẫn, hoặc null nếu người dùng huỷ. */
export async function saveCanvas(canvas, { ask, name, settings, unit }) {
  let format = settings.format;
  let token;
  if (ask) {
    const answer = await api.askSavePath(name);
    if (!answer) return null;
    ({ token, format } = answer);
  }
  const payload = { token, name, format };
  if (format === 'pdf' || format === 'webp') {
    const { width, height } = canvas;
    const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
    const rgba = new Uint8Array(data.buffer);
    if (format === 'pdf') payload.bytes = await buildPdf({ rgba, width, height, unit });
    else Object.assign(payload, { bytes: rgba, rgba: true, width, height, quality: settings.quality });
  } else {
    payload.bytes = await encode(canvas, format, settings.quality);
  }
  return api.writeFile(payload);
}

export function cropBase(base, doc) {
  const crop = roundRect(doc.crop);
  const out = newCanvas(crop.w, crop.h);
  out.getContext('2d').drawImage(base, -crop.x, -crop.y);
  return out;
}

/** text: chữ đã đọc trong ảnh, để tìm lại ảnh theo nội dung. */
export async function addToHistory(base, doc, result, resultPng, text = '') {
  const cropped = cropBase(base, doc);
  return api.historyAdd({
    base: await encode(cropped, 'png'),
    doc: croppedDoc(doc),
    text,
    result: resultPng ?? await encode(result, 'png'),
    thumb: await encode(thumbnail(result), 'png'),
    width: result.width,
    height: result.height,
  });
}

/** Phóng to và chuyển xám để bộ đọc chữ nhận ra chữ nhỏ. Mức 2 lần cho ít lỗi nhất khi đo với chữ 12-18px. */
export function prepareForOcr(source, unit) {
  const wanted = Math.max(1, 2 / unit);
  const k = Math.min(wanted, Math.sqrt(16e6 / (source.width * source.height)), 8000 / source.width, 8000 / source.height);
  const tiny = newCanvas(16, 16);
  const t = tiny.getContext('2d', { willReadFrequently: true });
  t.drawImage(source, 0, 0, 16, 16);
  const { data } = t.getImageData(0, 0, 16, 16);
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  const dark = sum / 256 < 110;
  const pad = 20; // chữ sát mép hay bị bỏ sót
  const out = newCanvas(source.width * k + pad * 2, source.height * k + pad * 2);
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, pad, pad, source.width * k, source.height * k);
  // Tự chuyển xám vì trình duyệt trên Mac không có bộ lọc của canvas
  const image = ctx.getImageData(pad, pad, Math.round(source.width * k), Math.round(source.height * k));
  const px = image.data;
  for (let i = 0; i < px.length; i += 4) {
    const gray = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    px[i] = px[i + 1] = px[i + 2] = dark ? 255 - gray : gray;
  }
  ctx.putImageData(image, pad, pad);
  return encode(out, 'png');
}

export async function decode(bytes) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const canvas = newCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas;
}

export { renderResult };
