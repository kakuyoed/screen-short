// Chép bộ đọc chữ Tesseract vào giao diện, chỉ lấy đúng những file cần dùng.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'src', 'renderer', 'vendor');
const files = [
  'node_modules/tesseract.js/dist/tesseract.esm.min.js',
  'node_modules/tesseract.js/dist/worker.min.js',
  'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'assets/tessdata/vie.traineddata.gz',
  'assets/tessdata/eng.traineddata.gz',
];
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const f of files) fs.copyFileSync(path.join(root, f), path.join(out, path.basename(f)));
