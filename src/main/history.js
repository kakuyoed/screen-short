const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const ID = /^\d{13}-[0-9a-f]{8}$/;

/**
 * Mỗi ảnh là một thư mục: base.png (ảnh gốc), doc.json (các nét vẽ),
 * result.png (ảnh đã sửa), thumb.png, meta.json.
 */
class History {
  constructor(dir) {
    this.dir = dir;
  }

  folder(id) {
    if (!ID.test(id)) throw new Error('Mã ảnh không hợp lệ');
    return path.join(this.dir, id);
  }

  file(id, name) {
    return path.join(this.folder(id), name);
  }

  async add({ base, doc, result, thumb, name, width, height }) {
    const id = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    await fs.mkdir(this.folder(id), { recursive: true });
    await fs.writeFile(this.file(id, 'base.png'), base);
    await this.update(id, { doc, result, thumb, meta: { id, name, createdAt: Date.now(), width, height, text: '' } });
    return id;
  }

  async update(id, { doc, result, thumb, meta }) {
    const writes = [];
    if (doc) writes.push(fs.writeFile(this.file(id, 'doc.json'), JSON.stringify(doc)));
    if (result) writes.push(fs.writeFile(this.file(id, 'result.png'), result));
    if (thumb) writes.push(fs.writeFile(this.file(id, 'thumb.png'), thumb));
    await Promise.all(writes);
    if (meta) {
      const old = await this.meta(id).catch(() => ({}));
      await fs.writeFile(this.file(id, 'meta.json'), JSON.stringify({ ...old, ...meta }));
    }
  }

  async meta(id) {
    return JSON.parse(await fs.readFile(this.file(id, 'meta.json'), 'utf8'));
  }

  async load(id) {
    const [base, doc, meta] = await Promise.all([
      fs.readFile(this.file(id, 'base.png')),
      fs.readFile(this.file(id, 'doc.json'), 'utf8').then(JSON.parse),
      this.meta(id),
    ]);
    return { id, base, doc, meta };
  }

  read(id, name) {
    return fs.readFile(this.file(id, name));
  }

  async list() {
    const names = await fs.readdir(this.dir).catch(() => []);
    const ids = names.filter((n) => ID.test(n)).sort().reverse();
    const items = await Promise.all(ids.map((id) => this.meta(id).catch(() => null)));
    return items.filter(Boolean);
  }

  async remove(id) {
    await fs.rm(this.folder(id), { recursive: true, force: true });
  }

  /** Xóa bớt ảnh cũ nhất, trừ những ảnh đang mở. */
  async prune(limit, keep = new Set()) {
    const names = await fs.readdir(this.dir).catch(() => []);
    const old = names.filter((n) => ID.test(n)).sort().reverse().slice(limit);
    await Promise.all(old.filter((id) => !keep.has(id)).map((id) => this.remove(id)));
  }
}

module.exports = { History };
