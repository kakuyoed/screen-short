const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const pad = (n, len = 2) => String(n).padStart(len, '0');

function formatName(pattern, date = new Date()) {
  const parts = {
    yyyy: date.getFullYear(),
    MM: pad(date.getMonth() + 1),
    dd: pad(date.getDate()),
    HH: pad(date.getHours()),
    mm: pad(date.getMinutes()),
    ss: pad(date.getSeconds()),
  };
  const name = pattern
    .replace(/\{(\w+)\}/g, (all, key) => parts[key] ?? all)
    // Các ký tự Windows không cho phép trong tên file
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/[. ]+$/, '')
    .trim();
  return name || 'Chup';
}

/** Không bao giờ ghi đè file cũ: trùng tên thì thêm (2), (3)... */
function uniquePath(dir, name, ext) {
  let candidate = path.join(dir, `${name}.${ext}`);
  for (let i = 2; fs.existsSync(candidate); i++) candidate = path.join(dir, `${name} (${i}).${ext}`);
  return candidate;
}

/** PDF một trang, ảnh nén không mất nét. unit = số pixel thật trên mỗi pixel giao diện. */
function buildPdf({ rgba, width, height, unit = 1 }) {
  if (rgba.length !== width * height * 4) throw new Error('Dữ liệu ảnh không khớp kích thước');
  const rgb = Buffer.allocUnsafe(width * height * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    const a = rgba[i + 3] / 255;
    const white = 255 * (1 - a);
    rgb[j] = rgba[i] * a + white;
    rgb[j + 1] = rgba[i + 1] * a + white;
    rgb[j + 2] = rgba[i + 2] * a + white;
  }
  const pt = 0.75 / unit; // 96 px = 72 pt
  const w = (width * pt).toFixed(2);
  const h = (height * pt).toFixed(2);
  const image = zlib.deflateSync(rgb);
  const content = Buffer.from(`q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`);
  const objects = [
    [Buffer.from('<< /Type /Catalog /Pages 2 0 R >>')],
    [Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')],
    [Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`)],
    [
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${image.length} >>\nstream\n`),
      image,
      Buffer.from('\nendstream'),
    ],
    [Buffer.from(`<< /Length ${content.length} >>\nstream\n`), content, Buffer.from('\nendstream')],
  ];
  const chunks = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let offset = chunks[0].length;
  const push = (b) => { chunks.push(b); offset += b.length; };
  const offsets = objects.map((body, i) => {
    const at = offset;
    push(Buffer.from(`${i + 1} 0 obj\n`));
    body.forEach(push);
    push(Buffer.from('\nendobj\n'));
    return at;
  });
  const xref = offset;
  push(Buffer.from(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${pad(o, 10)} 00000 n \n`).join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  return Buffer.concat(chunks);
}

module.exports = { formatName, uniquePath, buildPdf };
