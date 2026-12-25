// Chạy app đã biên dịch trên Windows và thao tác như người dùng.
// Điều khiển qua cổng gỡ lỗi của WebView2, nền để chụp là một trang Edge phủ kín màn hình.
//   node test/e2e.mjs [kịch bản...]     cần playwright-core và biến APP_EXE
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const exe = process.env.APP_EXE;
const shots = process.env.SHOTS;
const PORT = 9333;
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const near = (a, b, tol = 12) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const powershell = (script) => execFileSync('powershell', ['-NoProfile', '-STA', '-Command', script], { encoding: 'utf8' }).trim();

async function until(fn, what, ms = 10000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) { last = e; }
    await wait(50);
  }
  throw new Error(`Chờ quá lâu: ${what}${last ? ` (${last.message})` : ''}`);
}

const PAGE = `<title>Cửa sổ mẫu</title><style>body{margin:0;background:#fff;overflow:hidden}div,p{position:absolute;margin:0}</style>
<div style="left:100px;top:100px;width:350px;height:150px;background:#f00"></div><div style="left:450px;top:100px;width:350px;height:150px;background:#00f"></div>
<p style="left:120px;top:275px;font:20px sans-serif">Mật khẩu: 0912 345 678</p>
<p style="left:120px;top:330px;font:15px/1.6 'Segoe UI'">Đơn hàng số 12345 đã được giao thành công.<br>Please check your email for details.</p>`;

let backdrop;
let probe; // trang phụ để đọc điểm ảnh của file ảnh

async function pixels(file, points) {
  const data = fs.readFileSync(file).toString('base64');
  return probe.evaluate(async ([d, pts]) => {
    const image = new Image();
    image.src = `data:image/*;base64,${d}`;
    await image.decode();
    const c = document.createElement('canvas');
    c.width = image.naturalWidth;
    c.height = image.naturalHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const all = new Uint32Array(ctx.getImageData(0, 0, c.width, c.height).data.buffer);
    return {
      width: c.width, height: c.height, colors: new Set(all).size,
      at: pts.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3)),
    };
  }, [data, points]);
}

async function launch(settings = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-e2e-'));
  const saveDir = path.join(dir, 'out');
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ welcomed: true, saveDir, ...settings }));
  const env = { ...process.env, SCREENSHORT_DATA: dir, SCREENSHORT_TEST_PORT: String(PORT) };
  const app = spawn(exe, [], { env, stdio: 'ignore' });
  let exited = false;
  app.on('exit', () => { exited = true; });
  await wait(1500);
  const errors = [];
  const seen = new WeakSet();
  let browser = null;
  let trouble = '';

  // Đóng hết cửa sổ thì trình duyệt nhúng cũng tắt, nên phải nối lại khi cần
  async function pages() {
    if (!browser?.isConnected()) browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 2000 });
    const all = browser.contexts().flatMap((c) => c.pages()).filter((p) => !p.isClosed());
    for (const p of all) {
      if (seen.has(p)) continue;
      seen.add(p);
      p.on('pageerror', (e) => errors.push(`${p.url()}: ${e.stack}`));
      p.on('console', (m) => { if (m.type() === 'error' && !/Parameter not found/.test(m.text())) errors.push(`${p.url()}: ${m.text()} ${m.location().url}`); });
    }
    return all;
  }
  const open = async (kind) => {
    trouble = '';
    try { return (await pages()).filter((p) => p.url().includes(`/pages/${kind}.html`)); } catch (e) { trouble = e.message.split('\n')[0]; return []; }
  };
  const run = (...args) => spawn(exe, args, { env, stdio: 'ignore' });

  return {
    dir, saveDir,
    page: (kind) => until(async () => {
      for (const p of await open(kind)) if (await p.evaluate(() => document.body.dataset.ready === 'true')) return p;
      if (trouble) throw new Error(trouble);
      return null;
    }, `cửa sổ ${kind}`, 20000),
    gone: (kind) => until(async () => !(await open(kind)).length, `đóng ${kind}`),
    capture: (mode) => run(`--capture=${mode}`),
    openHistory: () => run(),
    keys: (combo) => powershell(`Add-Type -AssemblyName System.Windows.Forms; [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); [System.Windows.Forms.SendKeys]::SendWait('${combo}')`),
    clip: () => JSON.parse(powershell('Add-Type -AssemblyName System.Windows.Forms,System.Drawing; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $i=[Windows.Forms.Clipboard]::GetImage(); $w=0; $h=0; if($i){$w=$i.Width;$h=$i.Height}; @{width=$w;height=$h;text=[Windows.Forms.Clipboard]::GetText()} | ConvertTo-Json -Compress')),
    saved: () => (fs.existsSync(saveDir) ? fs.readdirSync(saveDir) : []),
    settings: () => JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')),
    history() {
      const h = path.join(dir, 'history');
      if (!fs.existsSync(h)) return [];
      return fs.readdirSync(h).sort().map((id) => {
        const read = (n) => JSON.parse(fs.readFileSync(path.join(h, id, n), 'utf8'));
        return { id, dir: path.join(h, id), doc: read('doc.json'), meta: read('meta.json') };
      });
    },
    async snap(page, name) { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); },
    /** Ảnh chụp cả màn hình thật, để thấy đúng cái người dùng thấy. */
    screen(name) {
      if (!shots) return;
      const file = path.resolve(shots, `${name}.png`).replaceAll("'", "''");
      powershell(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${file}')`);
    },
    async close() {
      assert.ok(!exited, 'app đã tự thoát giữa chừng');
      await browser?.close().catch(() => {});
      execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
      const log = path.join(dir, 'errors.log');
      if (fs.existsSync(log)) errors.push(fs.readFileSync(log, 'utf8'));
      assert.deepEqual(errors, [], 'Có lỗi trong lúc chạy');
    },
    kill() { try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* đã tắt */ } return errors; },
  };
}

async function drag(page, x1, y1, x2, y2) {
  await page.mouse.move(x1, y1);
  await page.mouse.down();
  await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 4 });
  await page.mouse.move(x2, y2, { steps: 4 });
  await page.mouse.up();
}
/** Phím làm cửa sổ đóng lại: cửa sổ có thể biến mất trước khi nhả phím. */
const pressAndClose = (page, key) => page.keyboard.press(key).catch((e) => { if (!/closed/i.test(e.message)) throw e; });
/** Thời gian thật từ lúc bấm phím tới lúc lớp phủ hiện, không tính thời gian nối của bài thử. */
async function timed(t, name) {
  const sent = Number(t.keys('^+1'));
  const p = await t.page('overlay');
  const shown = await p.evaluate(() => performance.timeOrigin + performance.getEntriesByName('shown')[0].startTime);
  const loaded = await p.evaluate(() => performance.timeOrigin);
  console.log(`  ${name}: bấm phím -> lớp phủ hiện ${Math.round(shown - sent)} ms (mở trình duyệt nhúng ${Math.round(loaded - sent)} ms)`);
  return p;
}
const sizeText = async (p) => (await p.locator('#size').textContent()).split(' × ').map(Number);

const scenarios = {
  async speed(t) {
    for (const name of ['ngay sau khi mở app', 'lần 2', 'lần 3', 'lần 4']) {
      await pressAndClose(await timed(t, name), 'Escape');
      await t.gone('overlay');
      await wait(2000);
    }
    const ram = powershell("$p=Get-Process screen-short,msedgewebview2 -EA SilentlyContinue; '{0} tiến trình, {1:N0} MB' -f $p.Count, (($p | Measure-Object PrivateMemorySize64 -Sum).Sum/1MB)");
    console.log(`  Khi chạy ngầm: ${ram}`);
  },

  async capture(t) {
    // Bấm phím tắt thật khi đang ở app khác
    let p = await timed(t, 'lần đầu');
    const view = await p.evaluate(() => [innerWidth, innerHeight, screen.width, screen.height, devicePixelRatio]);
    assert.deepEqual(view.slice(0, 2), view.slice(2, 4), 'lớp phủ phải kín màn hình');
    // Phím thật phải tới được lớp phủ dù chưa bấm chuột vào
    await wait(300);
    t.keys('{ESC}');
    await t.gone('overlay');
    t.capture('region');
    p = await t.page('overlay');
    await p.mouse.move(400, 180);
    await drag(p, 100, 100, 800, 500);
    await until(() => p.locator('#bar').isVisible(), 'thanh công cụ');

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
    await p.locator('.text-input').pressSequentially('Bấm vào đây');
    await p.keyboard.press('Escape');
    await until(async () => !(await p.locator('.text-input').count()), 'ô chữ đóng');
    t.screen('01-du-loai-net');
    await p.keyboard.press('v');
    await p.mouse.click(420, 380); await p.keyboard.press('Delete');
    await p.keyboard.press('Control+z'); await p.keyboard.press('Control+y');
    await drag(p, 800, 500, 780, 490);
    const size = await sizeText(p);
    await pressAndClose(p, 'Enter');
    await t.gone('overlay');
    const toast = await t.page('toast');
    t.screen('02-anh-thu-nho');

    const clip = t.clip();
    assert.deepEqual([clip.width, clip.height], size);
    const [item] = t.history();
    assert.deepEqual(item.doc.shapes.map((s) => s.type).sort(), ['arrow', 'blur', 'ellipse', 'highlight', 'line', 'pen', 'rect', 'step', 'step', 'text']);
    const u = item.doc.unit;
    const { at } = await pixels(path.join(item.dir, 'base.png'), [[Math.round(100 * u), Math.round(50 * u)], [Math.round(500 * u), Math.round(50 * u)]]);
    assert.ok(near(at[0], [255, 0, 0]) && near(at[1], [0, 0, 255]), `màu sai: ${JSON.stringify(at)}`);

    await toast.locator('#save').click();
    await until(() => t.saved().length === 1, 'file đã lưu');
    t.capture('repeat');
    p = await t.page('overlay');
    assert.deepEqual(await sizeText(p), size);
    await pressAndClose(p, 'Control+s');
    await t.gone('overlay');
    await until(() => t.saved().length === 2, 'file thứ hai');

    t.capture('screen');
    p = await t.page('overlay');
    assert.deepEqual(await sizeText(p), [Math.round(view[2] * view[4]), Math.round(view[3] * view[4])]);
    const box = await p.locator('#bar').boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= view[1] && box.x >= 0 && box.x + box.width <= view[0]);
    const before = t.history().length;
    await pressAndClose(p, 'Escape');
    await t.gone('overlay');
    assert.equal(t.history().length, before);
  },

  async editor(t) {
    t.capture('region');
    const o = await t.page('overlay');
    await drag(o, 100, 100, 700, 400);
    await pressAndClose(o, 'Control+o');
    let p = await t.page('editor');
    const [{ id, dir: itemDir, doc: { unit } }] = t.history();
    const natural = Number(await p.locator('#width').inputValue());
    assert.ok(Math.abs(natural - 600 * unit) <= 2);
    await p.keyboard.press('s');
    const c = await p.locator('#canvas').boundingBox();
    const [cx, cy] = [c.x + c.width / 2, c.y + c.height / 2];
    await drag(p, cx - 60, cy - 40, cx + 60, cy + 40);
    await p.locator('#beauty').check();
    await p.locator('.bg').nth(1).click();
    await t.snap(p, '03-lam-dep');
    const padded = Number(await p.locator('#width').inputValue());
    assert.equal(padded, Math.round(natural + 96 * unit));
    await p.locator('#width').fill('400');
    await p.keyboard.press('Enter');
    assert.equal(await p.locator('#width').inputValue(), '400');

    const magic = { png: '89504e47', jpg: 'ffd8ff', webp: '52494646', pdf: '25504446' };
    for (const [format, head] of Object.entries(magic)) {
      const before = t.saved().length;
      await p.evaluate((f) => window.__TAURI__.core.invoke('settings_set', { patch: { format: f } }), format);
      await p.keyboard.press('Control+s');
      const file = await until(() => (t.saved().length > before ? t.saved().find((f) => f.endsWith(format)) : null), `file ${format}`);
      await until(async () => (await p.locator('#status').textContent()).includes(file), 'báo đã lưu');
      const full = path.join(t.saveDir, file);
      assert.ok(fs.readFileSync(full).toString('hex').startsWith(head), format);
      if (format !== 'pdf') assert.equal((await pixels(full, [])).width, 400, format);
    }

    await p.locator('#scales button', { hasText: '100%' }).click();
    await p.locator('#beauty').uncheck();
    await p.keyboard.press('c');
    await drag(p, cx - 100, cy - 50, cx + 100, cy + 50);
    await p.locator('#crop-done').click();
    const cropped = Number(await p.locator('#width').inputValue());
    assert.ok(cropped < natural);

    // Đóng ngay sau khi sửa vẫn phải lưu; mở lại còn nguyên từng nét
    await p.evaluate(() => { window.__TAURI__.core.invoke('close_window'); });
    await t.gone('editor');
    assert.equal((await pixels(path.join(itemDir, 'result.png'), [])).width, cropped);
    t.openHistory();
    const h = await t.page('history');
    await until(() => h.locator('.item img').first().evaluate((i) => i.naturalWidth > 0), 'ảnh thu nhỏ');
    await t.snap(h, '04-lich-su');
    await h.locator('.pic').first().click();
    p = await t.page('editor');
    assert.equal(Number(await p.locator('#width').inputValue()), cropped);
    assert.equal(t.history().find((x) => x.id === id).doc.shapes[0].type, 'spotlight');
  },

  async ocr(t) {
    // Chế độ riêng: quét tới đâu lấy chữ tới đó, màn hình chụp không đóng
    t.keys('^+6');
    let p = await t.page('overlay');
    const done = () => until(() => p.locator('#found').getAttribute('data-state').then((s) => s === 'done'), 'đọc xong', 30000);
    let start = Date.now();
    await drag(p, 105, 325, 560, 385);
    await done();
    const text = await p.locator('#text').inputValue();
    console.log(`  Quét lần 1 sau ${Date.now() - start} ms: ${JSON.stringify(text)}`);
    assert.match(text, /Đơn hàng số 12345 đã được giao thành công/);
    assert.match(text, /Please check your email/);
    assert.equal(t.clip().text.replace(/\r/g, ''), text);
    t.screen('05-lay-chu');
    assert.ok(await p.locator('#bar').isHidden(), 'chế độ lấy chữ không có thanh vẽ');
    await p.locator('#join').click();
    await until(() => !t.clip().text.includes('\n'), 'gộp dòng rồi copy lại');
    start = Date.now();
    await drag(p, 105, 265, 480, 312);
    await done();
    console.log(`  Quét lần 2 sau ${Date.now() - start} ms`);
    assert.match(await p.locator('#text').inputValue(), /0912 345 678/);
    assert.match(t.clip().text, /0912 345 678/);
    t.keys('{ESC}');
    await t.gone('overlay');
    assert.equal(t.history().length, 0, 'chỉ lấy chữ thì không lưu ảnh');

    // Đang chụp bình thường: đọc chữ rồi vẫn vẽ và copy ảnh tiếp được
    t.capture('region');
    p = await t.page('overlay');
    await drag(p, 105, 325, 560, 385);
    await p.keyboard.press('Control+e');
    await done();
    await p.keyboard.press('Escape');
    await until(() => p.locator('#bar').isVisible(), 'thanh công cụ hiện lại');
    await p.keyboard.press('r'); await drag(p, 380, 332, 420, 350);
    await pressAndClose(p, 'Enter');
    await t.gone('overlay');
    assert.equal(t.history()[0].doc.shapes.length, 1);
    t.openHistory();
    const h = await t.page('history');
    await h.locator('#search').fill('don hang');
    await until(async () => (await h.locator('.item').count()) === 1, 'tìm không dấu');
    await h.locator('#search').fill('khong co');
    await until(async () => (await h.locator('.item').count()) === 0, 'không khớp');

    // Từ cửa sổ sửa: kết quả mở ở cửa sổ riêng
    await h.locator('#search').fill('');
    await h.locator('.pic').first().click();
    await (await t.page('editor')).keyboard.press('Control+e');
    const w = await t.page('text');
    await until(() => w.evaluate(() => document.body.dataset.done === 'true'), 'đọc xong', 30000);
    assert.match(await w.locator('#text').inputValue(), /Please check your email/);
  },

  async windows(t) {
    t.capture('window');
    const p = await t.page('picker');
    await t.snap(p, '06-chon-cua-so');
    await p.locator('.win', { hasText: 'Cửa sổ mẫu' }).first().click();
    const e = await t.page('editor');
    await t.snap(e, '07-chup-cua-so');
    const [item] = t.history();
    const image = await pixels(path.join(item.dir, 'base.png'), []);
    assert.ok(image.colors > 10, 'ảnh cửa sổ bị trống');
    const clip = t.clip();
    assert.deepEqual([clip.width, clip.height], [image.width, image.height]);

    const start = Date.now();
    t.capture('delay');
    await t.page('countdown');
    t.screen('08-hen-gio');
    const o = await t.page('overlay');
    assert.ok(Date.now() - start >= 2900);
    assert.ok(await o.locator('#hint').isVisible());
    await wait(300);
    t.keys('{ESC}'); // Esc lúc đếm ngược phải được trả lại cho lớp phủ
    await t.gone('overlay');
  },

  async settings(t) {
    const p = await t.page('settings');
    assert.ok(await p.locator('#welcome').isVisible());
    await t.snap(p, '09-cai-dat');
    const key = p.locator('.key').first();
    await key.click();
    await p.keyboard.press('q'); // phím chữ đơn lẻ không được nhận
    assert.match(await key.textContent(), /Nhấn phím/);
    await p.keyboard.press('Control+Alt+q');
    await until(() => t.settings().shortcuts.region === 'Control+Alt+Q', 'phím tắt mới');
    await p.locator('.key').nth(1).click();
    await p.keyboard.press('Control+Alt+q');
    await until(async () => (await p.locator('.error').count()) === 1, 'báo phím trùng');
    await p.locator('.key').nth(1).click();
    await p.keyboard.press('Delete');
    await until(() => t.settings().shortcuts.screen === '', 'bỏ phím tắt');
    await p.locator('#format').selectOption('webp');
    await p.locator('#saveOnCopy').check();
    await until(() => t.settings().format === 'webp' && t.settings().saveOnCopy, 'lưu cài đặt');
    t.keys('^%q');
    const o = await t.page('overlay');
    await drag(o, 110, 110, 400, 300);
    await pressAndClose(o, 'Enter');
    await until(() => t.saved().some((f) => f.endsWith('.webp')), 'copy kèm lưu webp');
  },
};

const names = process.argv.slice(2).filter((a) => scenarios[a]);
if (shots) fs.mkdirSync(shots, { recursive: true });
const html = path.join(os.tmpdir(), 'ss-nen.html');
fs.writeFileSync(html, `<meta charset="utf-8">${PAGE}`);
backdrop = await chromium.launch({ channel: process.env.CHANNEL ?? 'msedge', headless: false, args: ['--kiosk', '--test-type'], ignoreDefaultArgs: ['--enable-automation'] });
const context = await backdrop.newContext({ viewport: null });
const page = await context.newPage();
await page.goto(`file:///${html.replaceAll('\\', '/')}`);
const cdp = await context.newCDPSession(page);
const { windowId } = await cdp.send('Browser.getWindowForTarget');
await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'fullscreen' } });
await wait(1500);
// Trình duyệt có thể chèn thanh thông báo ở trên: kéo nội dung về đúng toạ độ màn hình
console.log('Trang nền lệch', await page.evaluate(() => {
  const x = screenX + (outerWidth - innerWidth) / 2;
  const y = screenY + outerHeight - innerHeight;
  Object.assign(document.body.style, { position: 'absolute', width: '100vw', left: `${-x}px`, top: `${-y}px` });
  return [x, y];
}));
const hidden = await chromium.launch({ channel: process.env.CHANNEL ?? 'msedge' });
probe = await hidden.newPage();
await wait(2000);

let failed = 0;
for (const name of names.length ? names : Object.keys(scenarios)) {
  const start = Date.now();
  const t = await launch(name === 'settings' ? { welcomed: false } : {});
  try {
    await scenarios[name](t);
    await t.close();
    console.log(`✓ ${name} (${((Date.now() - start) / 1000).toFixed(1)}s)`);
  } catch (err) {
    failed++;
    try { t.screen(`loi-${name}`); } catch { /* không chụp được thì thôi */ }
    console.log(`✗ ${name}\n${err.stack}\n${t.kill().join('\n')}`);
  }
  await wait(500);
}
await hidden.close();
await backdrop.close();
process.exit(failed ? 1 : 0);
