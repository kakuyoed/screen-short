const path = require('node:path');

const IDLE_MS = 2 * 60 * 1000;
// Khi đóng gói, tiến trình phụ của bộ đọc chữ phải nằm ngoài app.asar.
const unpacked = (p) => p.replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked');
const tessdata = unpacked(path.join(__dirname, '..', '..', 'assets', 'tessdata'));

let workerPromise = null;
let queue = Promise.resolve();
let idleTimer = null;

function getWorker() {
  workerPromise ??= (async () => {
    const { createWorker } = require('tesseract.js');
    return createWorker('vie+eng', 1, {
      langPath: tessdata,
      cacheMethod: 'none',
      workerPath: unpacked(path.join(path.dirname(require.resolve('tesseract.js/package.json')), 'src', 'worker-script', 'node', 'index.js')),
      errorHandler: (err) => console.error('OCR:', err),
    });
  })().catch((err) => {
    workerPromise = null;
    throw err;
  });
  return workerPromise;
}

async function shutdown() {
  const current = workerPromise;
  workerPromise = null;
  if (current) await current.then((w) => w.terminate()).catch(() => {});
}

function recognize(png) {
  clearTimeout(idleTimer);
  const job = queue.then(async () => {
    const worker = await getWorker();
    const { data } = await worker.recognize(Buffer.from(png));
    return { text: data.text.trim(), confidence: data.confidence };
  });
  queue = job.catch(() => {}).then(() => {
    // Trả lại bộ nhớ khi không dùng một lúc
    clearTimeout(idleTimer);
    idleTimer = setTimeout(shutdown, IDLE_MS);
    idleTimer.unref?.();
  });
  return job;
}

module.exports = { recognize, shutdown };
