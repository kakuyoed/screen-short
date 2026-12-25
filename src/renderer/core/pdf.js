/** PDF một trang, ảnh nén không mất nét. unit = số pixel thật trên mỗi pixel giao diện. */
export async function buildPdf({ rgba, width, height, unit = 1 }) {
  if (rgba.length !== width * height * 4) throw new Error('Dữ liệu ảnh không khớp kích thước');
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    const a = rgba[i + 3] / 255;
    const white = 255 * (1 - a);
    rgb[j] = rgba[i] * a + white;
    rgb[j + 1] = rgba[i + 1] * a + white;
    rgb[j + 2] = rgba[i + 2] * a + white;
  }
  const deflated = new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'));
  const image = new Uint8Array(await new Response(deflated).arrayBuffer());

  const pt = 0.75 / unit; // 96 px = 72 pt
  const w = (width * pt).toFixed(2);
  const h = (height * pt).toFixed(2);
  const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
  const objects = [
    ['<< /Type /Catalog /Pages 2 0 R >>'],
    ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
    [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`],
    [`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${image.length} >>\nstream\n`, image, '\nendstream'],
    [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`],
  ];
  const ascii = new TextEncoder();
  const chunks = [];
  let offset = 0;
  const push = (part) => {
    const bytes = typeof part === 'string' ? ascii.encode(part) : part;
    chunks.push(bytes);
    offset += bytes.length;
  };
  push('%PDF-1.4\n');
  push(Uint8Array.of(0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a)); // báo cho trình đọc biết đây là file nhị phân
  const offsets = objects.map((parts, i) => {
    const at = offset;
    push(`${i + 1} 0 obj\n`);
    parts.forEach(push);
    push('\nendobj\n');
    return at;
  });
  const xref = offset;
  push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${
    offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
  }trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(offset);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
