// Chạy app thật và thao tác như người dùng. Cần playwright (hoặc playwright-core).
//   node test/e2e.cjs            chạy hết
//   node test/e2e.cjs capture    chạy một kịch bản
// Linux không có màn hình: xvfb-run -s "-screen 0 1280x800x24" bash -c "openbox & sleep 1; node test/e2e.cjs"
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let electron;
try { ({ _electron: electron } = require('playwright')); } catch { ({ _electron: electron } = require('playwright-core')); }

const root = path.join(__dirname, '..');
const shots = process.env.SHOTS;
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

async function until(fn, what, ms = 6000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    await wait(50);
  }
  throw new Error(`Chờ quá lâu: ${what}${last ? ` (${last.message})` : ''}`);
}

let current = [];
async function launch(settings = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-e2e-'));
  const saveDir = path.join(dir, 'out');
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ welcomed: true, saveDir, ...settings }));
  const exe = process.env.APP_EXE;
  const app = await electron.launch({
    executablePath: exe || require(path.join(root, 'node_modules', 'electron')),
    args: [...(exe ? [] : [root]), `--user-data-dir=${dir}`, ...(process.env.E2E_ARGS?.split(' ') ?? []), ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
  });
  const errors = [];
  current = errors;
  // Hộp thoại lỗi sẽ chặn app, nên ghi lại thay vì hiện
  await app.evaluate(({ dialog }) => { dialog.showErrorBox = (_t, m) => console.error(`Error dialog: ${m}`); });
  app.process().stderr.on('data', (d) => { const s = String(d); if (/Error|Uncaught/.test(s) && !/ERROR:|dbus|GPU|gpu/.test(s)) errors.push(s); });
  app.on('window', (p) => {
    p.on('pageerror', (e) => errors.push(`${p.url()}: ${e.stack}`));
    p.on('console', (m) => { if (m.type() === 'warning') console.log(`  ${m.text()}`); if (m.type() === 'error') errors.push(`${p.url()}: ${m.text()}`); });
  });
  await until(() => app.evaluate(({ app: a }) => a.isReady()), 'app sẵn sàng');
  await wait(300);

  const t = {
    app, dir, saveDir, errors,
    page: (kind) => until(async () => {
      for (const p of app.windows()) {
        if (!p.isClosed() && p.url().includes(`/${kind}.html`) && await p.evaluate(() => document.body.dataset.ready === 'true')) return p;
      }
      return null;
    }, `cửa sổ ${kind}`, 20000),
    gone: (kind) => until(() => !app.windows().some((p) => !p.isClosed() && p.url().includes(`/${kind}.html`)), `đóng ${kind}`),
    capture: (mode) => app.evaluate(({ app: a }, m) => { a.emit('second-instance', {}, ['x', `--capture=${m}`]); }, mode),
    openHistory: () => app.evaluate(({ app: a }) => { a.emit('second-instance', {}, ['x']); }),
    /** Mở một cửa sổ có nội dung biết trước để chụp. */
    async backdrop(html, bounds = { x: 100, y: 100, width: 700, height: 400 }) {
      await app.evaluate(async ({ BrowserWindow }, [h, b]) => {
        const w = new BrowserWindow({ ...b, frame: false, title: 'Cửa sổ mẫu' });
        await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<title>Cửa sổ mẫu</title><style>body{margin:0;background:#fff}</style>${h}`)}`);
        w.setBounds(b);
        w.moveTop();
      }, [html, bounds]);
      await wait(700);
    },
    clip: () => app.evaluate(async ({ clipboard, nativeImage }) => {
      const [item] = await clipboard.read();
      const blob = item?.types.includes('image/png') ? await item.getType('image/png') : null;
      const size = blob ? nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer())).getSize() : {};
      return { ...size, text: await clipboard.readText() };
    }),
    /** Đọc màu điểm ảnh trong một file PNG/JPG. */
    pixel: (file, x, y) => app.evaluate(({ nativeImage }, [f, px, py]) => {
      const i = nativeImage.createFromPath(f);
      const { width } = i.getSize();
      const b = i.toBitmap();
      const o = (py * width + px) * 4;
      return [b[o + 2], b[o + 1], b[o]];
    }, [file, x, y]),
    history() {
      const h = path.join(dir, 'history');
      return fs.existsSync(h) ? fs.readdirSync(h).sort().map((id) => ({ id, dir: path.join(h, id), doc: JSON.parse(fs.readFileSync(path.join(h, id, 'doc.json'))), meta: JSON.parse(fs.readFileSync(path.join(h, id, 'meta.json'))) })) : [];
    },
    async snap(page, name) { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); },
    async close() {
      await app.close();
      assert.deepEqual(errors, [], 'Có lỗi trong lúc chạy');
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
  return t;
}

/** Phím làm cửa sổ đóng lại: cửa sổ có thể biến mất trước khi nhả phím. */
const pressAndClose = (page, key) => page.keyboard.press(key).catch((e) => { if (!/closed/.test(e.message)) throw e; });

async function drag(page, x1, y1, x2, y2) {
  await page.mouse.move(x1, y1);
  await page.mouse.down();
  await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 4 });
  await page.mouse.move(x2, y2, { steps: 4 });
  await page.mouse.up();
}
const near = (a, b, tol = 12) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const PAGE = '<div style="display:flex;height:150px"><div style="flex:1;background:#ff0000"></div><div style="flex:1;background:#0000ff"></div></div><p style="font:20px sans-serif;margin:20px">Mật khẩu: 0912 345 678</p>';

const scenarios = {
  async capture() {
    const t = await launch();
    await t.backdrop(PAGE);
    await t.capture('region');
    let p = await t.page('overlay');
    await p.mouse.move(400, 180);
    await wait(100);
    await t.snap(p, '01-kinh-lup');
    await drag(p, 100, 100, 800, 500);
    await until(() => p.locator('#bar').isVisible(), 'thanh công cụ');
    assert.match(await p.locator('#size').textContent(), /^\d+ × \d+$/);

    // Vẽ đủ loại nét
    await p.keyboard.press('r'); await drag(p, 130, 260, 330, 310);
    await p.keyboard.press('a'); await drag(p, 520, 420, 350, 300);
    await p.keyboard.press('o'); await drag(p, 600, 280, 740, 340);
    await p.keyboard.press('l'); await p.keyboard.down('Shift'); await drag(p, 130, 470, 300, 476); await p.keyboard.up('Shift');
    await p.keyboard.press('p'); await drag(p, 560, 460, 700, 470);
    await p.keyboard.press('h'); await drag(p, 125, 285, 320, 285);
    await p.keyboard.press('b'); await drag(p, 210, 265, 380, 305);
    await p.keyboard.press('n');
    for (const x of [420, 470, 520]) { await p.mouse.click(x, 380); await p.keyboard.press('Escape'); }
    await p.keyboard.press('t'); await p.mouse.click(420, 440);
    await p.locator('textarea').pressSequentially('Bấm vào đây');
    await t.snap(p, '02-dang-go-chu');
    await p.keyboard.press('Escape');
    await until(async () => !(await p.locator('textarea').count()), 'ô chữ đóng');
    await t.snap(p, '03-du-loai-net');

    // Xoá số 1, sau đó hoàn tác, làm lại
    await p.keyboard.press('v');
    await p.mouse.click(420, 380); await p.keyboard.press('Delete');
    await p.keyboard.press(`${mod}+z`); await p.keyboard.press(`${mod}+Shift+z`);
    // Chỉnh lại vùng chọn dù đã vẽ
    await drag(p, 800, 500, 780, 490);
    await t.snap(p, '04-xoa-buoc-1');
    const size = (await p.locator('#size').textContent()).split(' × ').map(Number);
    await pressAndClose(p, 'Enter');
    await t.gone('overlay');
    const toast = await t.page('toast');
    await t.snap(toast, '05-anh-thu-nho');

    const clip = await t.clip();
    assert.deepEqual([clip.width, clip.height], size);
    const [item] = t.history();
    const types = item.doc.shapes.map((s) => s.type);
    assert.deepEqual(types.sort(), ['arrow', 'blur', 'ellipse', 'highlight', 'line', 'pen', 'rect', 'step', 'step', 'text']);
    const line = item.doc.shapes.find((s) => s.type === 'line');
    assert.ok(Math.abs(line.y1 - line.y2) < 0.01, 'Shift phải giữ đường thẳng ngang');
    // Màu đúng (không lẫn đỏ với xanh)
    const base = path.join(item.dir, 'base.png');
    const u = item.doc.unit;
    assert.ok(near(await t.pixel(base, Math.round(100 * u), Math.round(50 * u)), [255, 0, 0]), 'phải là đỏ');
    assert.ok(near(await t.pixel(base, Math.round(500 * u), Math.round(50 * u)), [0, 0, 255]), 'phải là xanh');

    // Lưu từ ảnh thu nhỏ
    await toast.locator('#save').click();
    await until(() => fs.existsSync(t.saveDir) && fs.readdirSync(t.saveDir).length === 1, 'file đã lưu');

    // Chụp lại vùng cũ rồi Ctrl+S
    await t.capture('repeat');
    p = await t.page('overlay');
    assert.deepEqual((await p.locator('#size').textContent()).split(' × ').map(Number), size);
    await pressAndClose(p, `${mod}+s`);
    await t.gone('overlay');
    await until(() => fs.readdirSync(t.saveDir).length === 2, 'file thứ hai');

    // Toàn màn hình: thanh công cụ vẫn nằm trong màn hình. Esc huỷ, không lưu gì.
    await t.capture('screen');
    p = await t.page('overlay');
    const box = await p.locator('#bar').boundingBox();
    const view = await p.evaluate(() => [innerWidth, innerHeight]);
    assert.ok(box.y >= 0 && box.y + box.height <= view[1] && box.x >= 0 && box.x + box.width <= view[0]);
    const real = await t.app.evaluate(({ screen }) => { const d = screen.getPrimaryDisplay(); return `${Math.round(d.size.width * d.scaleFactor)} × ${Math.round(d.size.height * d.scaleFactor)}`; });
    assert.equal(await p.locator('#size').textContent(), real);
    await t.snap(p, '06-toan-man-hinh');
    const before = t.history().length;
    await pressAndClose(p, 'Escape');
    await t.gone('overlay');
    assert.equal(t.history().length, before);
    // Màu và độ dày được nhớ
    await t.close();
  },

  async editor() {
    const t = await launch({ format: 'png' });
    await t.backdrop(PAGE);
    await t.capture('region');
    const o = await t.page('overlay');
    await drag(o, 100, 100, 700, 400);
    await pressAndClose(o, `${mod}+o`);
    let p = await t.page('editor');
    const [{ id, dir: itemDir, doc: { unit } }] = t.history();
    const natural = Number(await p.locator('#width').inputValue());
    assert.ok(Math.abs(natural - 600 * unit) <= 2);

    await p.keyboard.press('s');
    const c = await p.locator('#canvas').boundingBox();
    await drag(p, c.x + c.width / 2 - 60, c.y + c.height / 2 - 40, c.x + c.width / 2 + 60, c.y + c.height / 2 + 40);
    await p.locator('#beauty').check();
    await p.locator('.bg').nth(1).click();
    await t.snap(p, '07-lam-dep');
    const padded = Number(await p.locator('#width').inputValue());
    assert.equal(padded, Math.round(natural + 96 * unit));
    await p.locator('#scales button', { hasText: '50%' }).click();
    assert.equal(Number(await p.locator('#width').inputValue()), Math.round(padded / 2));
    await p.locator('#width').fill('400');
    await p.keyboard.press('Enter');
    assert.equal(await p.locator('#width').inputValue(), '400');

    // Lưu đủ bốn định dạng
    const magic = { png: '89504e47', jpg: 'ffd8ff', webp: '52494646', pdf: '25504446' };
    for (const [format, head] of Object.entries(magic)) {
      await p.evaluate((f) => window.api.settingsSet({ format: f }), format);
      await p.keyboard.press(`${mod}+s`);
      const file = await until(() => fs.existsSync(t.saveDir) && fs.readdirSync(t.saveDir).find((f) => f.endsWith(format)), `file ${format}`);
      await until(async () => (await p.locator('#status').textContent()).includes(file), 'báo đã lưu');
      assert.ok(fs.readFileSync(path.join(t.saveDir, file)).toString('hex').startsWith(head), format);
      if (shots) fs.copyFileSync(path.join(t.saveDir, file), path.join(shots, `ketqua.${format}`));
    }

    // Cắt ảnh
    await p.locator('#scales button', { hasText: '100%' }).click();
    await p.locator('#beauty').uncheck();
    await p.keyboard.press('c');
    await t.snap(p, '08-cat-anh');
    await drag(p, c.x + c.width / 2 - 100, c.y + c.height / 2 - 50, c.x + c.width / 2 + 100, c.y + c.height / 2 + 50);
    await p.locator('#crop-done').click();
    const cropped = Number(await p.locator('#width').inputValue());
    assert.ok(cropped < natural);

    // Đóng ngay sau khi sửa vẫn phải lưu; mở lại còn nguyên từng nét
    await p.evaluate(() => { window.api.closeWindow(); }).catch(() => {});
    await t.gone('editor');
    const size = await t.app.evaluate(({ nativeImage }, f) => nativeImage.createFromPath(f).getSize(), path.join(itemDir, 'result.png'));
    assert.equal(size.width, cropped);
    await t.openHistory();
    const h = await t.page('history');
    await until(() => h.locator('.item img').first().evaluate((i) => i.naturalWidth > 0), 'ảnh thu nhỏ');
    await t.snap(h, '09-lich-su');
    await h.locator('.pic').first().click();
    p = await t.page('editor');
    assert.equal(Number(await p.locator('#width').inputValue()), cropped);
    assert.equal(t.history().find((x) => x.id === id).doc.shapes[0].type, 'spotlight');

    // Thoát app khi cửa sổ sửa đang mở
    await t.close();
  },

  async ocr() {
    const t = await launch();
    await t.backdrop('<div style="font:15px/1.6 sans-serif;padding:20px">Đơn hàng số 12345 đã được giao thành công.<br>Please check your email for details.</div>');
    await t.capture('ocr');
    const o = await t.page('overlay');
    await drag(o, 105, 105, 600, 190);
    let p = await t.page('text');
    const text = await p.locator('#text').inputValue();
    console.log(`  Đọc được: ${JSON.stringify(text)}`);
    assert.match(text, /Đơn hàng số 12345 đã được giao thành công/);
    assert.match(text, /Please check your email/);
    assert.equal((await t.clip()).text.replace(/\r/g, ''), text);
    await t.snap(p, '10-lay-chu');
    await p.locator('#join').click();
    assert.ok(!(await p.locator('#text').inputValue()).includes('\n'));
    await p.locator('#copy').click();
    await t.gone('text');
    assert.ok(!(await t.clip()).text.includes('\n'));
    assert.equal(t.history().length, 0, 'chỉ lấy chữ thì không lưu ảnh');

    // Từ thanh công cụ: chữ được ghi vào lịch sử để tìm lại
    await t.capture('region');
    const o2 = await t.page('overlay');
    await drag(o2, 105, 105, 600, 190);
    await pressAndClose(o2, `${mod}+e`);
    p = await t.page('text');
    await t.openHistory();
    const h = await t.page('history');
    await h.locator('#search').fill('don hang');
    await until(async () => (await h.locator('.item').count()) === 1, 'tìm không dấu');
    await h.locator('#search').fill('khong co');
    await until(async () => (await h.locator('.item').count()) === 0, 'không khớp');
    await t.close();
  },

  async windows() {
    const t = await launch({ delaySeconds: 3 });
    // Cửa sổ chọn không liệt kê cửa sổ của chính app, nên chỉ kiểm tra khi có app khác
    await t.capture('window');
    const p = await t.page('picker');
    await t.snap(p, '11-chon-cua-so');
    const target = p.locator('.win');
    if (await target.count()) {
      const name = await target.first().getAttribute('title');
      await target.first().click();
      const e = await t.page('editor');
      await t.snap(e, '12-chup-cua-so');
      const [item] = t.history();
      const clip = await t.clip();
      assert.deepEqual([clip.width, clip.height], [item.meta.width, item.meta.height]);
      // Ảnh phải có nội dung, không phải một màu trơn
      const colors = await t.app.evaluate(({ nativeImage }, f) => new Set(new Uint32Array(new Uint8Array(nativeImage.createFromPath(f).toBitmap()).buffer)).size, path.join(item.dir, 'base.png'));
      assert.ok(colors > 1, 'ảnh cửa sổ bị trắng');
      if (process.env.EXPECT_WINDOW) assert.equal(`${clip.width}x${clip.height}`, process.env.EXPECT_WINDOW, `chụp đúng độ nét gốc của ${name}`);
      console.log(`  Đã chụp cửa sổ "${name}" ${clip.width}x${clip.height}`);
    } else {
      assert.ok(!process.env.EXPECT_WINDOW, 'phải thấy cửa sổ');
      await p.keyboard.press('Escape');
    }

    // Hẹn giờ
    const start = Date.now();
    await t.capture('delay');
    const o = await t.page('overlay');
    assert.ok(Date.now() - start >= 2900);
    await pressAndClose(o, 'Escape');
    await t.gone('overlay');

    // Cài đặt: ghi phím tắt mới, báo trùng
    await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.close()));
    await t.app.evaluate(({ Menu, app: a }) => { void Menu; a.emit('second-instance', {}, ['x']); });
    const h = await t.page('history');
    await h.evaluate(() => window.api.settingsSet({ shortcuts: { region: 'Control+Alt+9', screen: 'Control+Alt+9' } }));
    const view = await h.evaluate(() => window.api.settingsGet());
    assert.ok(view.shortcutErrors.includes('screen'));
    const registered = await t.app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+9'));
    assert.equal(registered, !view.shortcutErrors.includes('region'));
    await t.close();
  },

  async settings() {
    const t = await launch({ welcomed: false });
    const p = await t.page('settings');
    assert.ok(await p.locator('#welcome').isVisible());
    await t.snap(p, '13-cai-dat');
    const key = p.locator('.key').first();
    await key.click();
    await p.keyboard.press('q'); // phím chữ đơn lẻ không được nhận
    assert.match(await key.textContent(), /Nhấn phím/);
    await p.keyboard.press('Control+Alt+q');
    await until(async () => /Q$/.test(await p.locator('.key').first().textContent()), 'phím tắt mới');
    const read = () => JSON.parse(fs.readFileSync(path.join(t.dir, 'settings.json')));
    assert.equal(read().shortcuts.region, 'Control+Alt+Q');
    assert.ok(await t.app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+Q')));
    await p.locator('.key').nth(1).click();
    await p.keyboard.press('Delete');
    await until(() => read().shortcuts.screen === '', 'bỏ phím tắt');
    await p.locator('#format').selectOption('webp');
    await p.locator('#saveOnCopy').check();
    await until(() => read().format === 'webp' && read().saveOnCopy, 'lưu cài đặt');
    await t.backdrop(PAGE, { x: 0, y: 0, width: 600, height: 300 });
    await t.capture('region');
    const o = await t.page('overlay');
    await drag(o, 10, 10, 400, 200);
    await pressAndClose(o, 'Enter');
    await until(() => fs.existsSync(t.saveDir) && fs.readdirSync(t.saveDir).some((f) => f.endsWith('.webp')), 'copy kèm lưu webp');
    await t.close();
  },
};

(async () => {
  const names = process.argv.slice(2).filter((a) => scenarios[a]);
  let failed = 0;
  for (const name of names.length ? names : Object.keys(scenarios)) {
    const start = Date.now();
    try {
      await scenarios[name]();
      console.log(`✓ ${name} (${((Date.now() - start) / 1000).toFixed(1)}s)`);
    } catch (err) {
      failed++;
      console.log(`✗ ${name}\n${err.stack}\n${current.join('\n')}`);
    }
  }
  process.exit(failed ? 1 : 0);
})();
