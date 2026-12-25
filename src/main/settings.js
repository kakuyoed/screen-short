const fs = require('node:fs');
const path = require('node:path');

const FORMATS = ['png', 'jpg', 'webp', 'pdf'];
const MODES = ['region', 'screen', 'window', 'repeat', 'delay', 'ocr'];

// Trên Mac, Cmd+Shift+3/4/5 đã thuộc về hệ thống nên dùng Option+Shift.
function defaultShortcuts(platform) {
  const prefix = platform === 'darwin' ? 'Alt+Shift+' : 'Control+Shift+';
  return Object.fromEntries(MODES.map((mode, i) => [mode, prefix + (i + 1)]));
}

function defaults({ platform = process.platform, picturesDir = '' } = {}) {
  return {
    shortcuts: defaultShortcuts(platform),
    saveDir: path.join(picturesDir, 'Screen Short'),
    format: 'png',
    quality: 92,
    filePattern: 'Chup_{yyyy}-{MM}-{dd}_{HH}-{mm}-{ss}',
    delaySeconds: 3,
    copyOnSave: true,
    saveOnCopy: false,
    showToast: true,
    openAtLogin: false,
    historyLimit: 200,
    welcomed: false,
    lastRegion: null,
    style: {
      color: '#e5342b',
      width: 4,
      fill: false,
      fontSize: 22,
      textStyle: 'plain',
      stepSize: 16,
      hlColor: '#ffe14d',
      hlWidth: 20,
      blurMode: 'pixel',
      blurAmount: 12,
    },
    beauty: { on: false, bg: 'sunset', padding: 48, radius: 12, shadow: 50 },
  };
}

const inRange = (min, max) => (v) => typeof v === 'number' && v >= min && v <= max;
const checks = {
  saveDir: (v) => typeof v === 'string' && v.length > 0,
  format: (v) => FORMATS.includes(v),
  quality: inRange(10, 100),
  filePattern: (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 120,
  delaySeconds: (v) => [3, 5, 10].includes(v),
  historyLimit: inRange(10, 2000),
  lastRegion: (v) => v === null || ['displayId', 'x', 'y', 'width', 'height'].every((k) => Number.isFinite(v?.[k])),
};

/** Gộp dữ liệu lạ vào cài đặt hiện tại; giá trị sai kiểu thì bỏ qua. */
function merge(base, patch) {
  const out = { ...base };
  if (!patch || typeof patch !== 'object') return out;
  for (const key of Object.keys(base)) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (['shortcuts', 'style', 'beauty'].includes(key)) {
      if (!value || typeof value !== 'object') continue;
      out[key] = { ...base[key] };
      for (const k of Object.keys(base[key])) {
        if (typeof value[k] === typeof base[key][k]) out[key][k] = value[k];
      }
    } else if (checks[key] ? checks[key](value) : typeof value === typeof base[key]) {
      out[key] = value;
    }
  }
  return out;
}

class Settings {
  constructor(file, opts) {
    this.file = file;
    this.data = defaults(opts);
    try {
      this.data = merge(this.data, JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('Không đọc được cài đặt, dùng mặc định:', err.message);
    }
  }

  update(patch) {
    this.data = merge(this.data, patch);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
    return this.data;
  }
}

module.exports = { Settings, defaults, merge, FORMATS, MODES };
