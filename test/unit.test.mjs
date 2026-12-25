import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import * as M from '../src/renderer/core/model.js';
import settingsModule from '../src/main/settings.js';
import files from '../src/main/files.js';
import historyModule from '../src/main/history.js';

const { Settings, defaults, merge } = settingsModule;
const { formatName, uniquePath, buildPdf } = files;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ss-'));
const style = defaults().style;

test('nét vẽ nhân độ dày theo độ nét màn hình', () => {
  assert.equal(M.createShape('rect', { x: 0, y: 0 }, style, 2).width, style.width * 2);
  assert.equal(M.createShape('highlight', { x: 0, y: 0 }, style, 1).color, style.hlColor);
});

test('giữ Shift: bám góc 45° và khung vuông', () => {
  const p = M.snapLine(0, 0, 100, 8);
  assert.ok(Math.abs(p.y) < 1e-9 && Math.abs(p.x - 100) < 1e-9);
  const d = M.snapLine(0, 0, 100, 90);
  assert.ok(Math.abs(d.x - d.y) < 1e-9);
  assert.deepEqual(M.snapSquare(10, 10, -20, 25), { x: -20, y: 40 });
});

test('kéo tay nắm qua phía đối diện vẫn ra khung hợp lệ', () => {
  assert.deepEqual(M.resizeRect({ x: 10, y: 10, w: 20, h: 20 }, 'se', { x: 0, y: 5 }), { x: 0, y: 5, w: 10, h: 5 });
  assert.deepEqual(M.resizeRect({ x: 10, y: 10, w: 20, h: 20 }, 'n', { x: 99, y: 0 }), { x: 10, y: 0, w: 20, h: 30 });
});

test('bấm trúng nét: khung rỗng chỉ bắt ở viền, khung tô kín bắt cả bên trong', () => {
  const r = { type: 'rect', x: 0, y: 0, w: 100, h: 100, width: 4 };
  assert.equal(M.hit(r, { x: 50, y: 50 }, 2), false);
  assert.equal(M.hit(r, { x: 1, y: 50 }, 2), true);
  assert.equal(M.hit({ ...r, fill: true }, { x: 50, y: 50 }, 2), true);
  const o = { type: 'ellipse', x: 0, y: 0, w: 100, h: 60, width: 4 };
  assert.equal(M.hit(o, { x: 50, y: 30 }, 2), false);
  assert.equal(M.hit(o, { x: 0, y: 30 }, 2), true);
});

test('nét nằm trên được chọn trước vùng làm mờ', () => {
  const line = { id: 'a', type: 'line', x1: 0, y1: 50, x2: 100, y2: 50, width: 4 };
  const blur = { id: 'b', type: 'blur', x: 0, y: 0, w: 100, h: 100 };
  assert.equal(M.hitTest([line, blur], { x: 50, y: 50 }, 2).id, 'a');
  assert.equal(M.hitTest([line, blur], { x: 50, y: 10 }, 2).id, 'b');
});

test('xoá một số bước thì các số sau tự đánh lại', () => {
  const steps = ['a', 'b', 'c'].map((id) => ({ id, type: 'step' }));
  assert.equal(M.stepNumber(steps, 'c'), 3);
  assert.equal(M.stepNumber(steps.filter((s) => s.id !== 'a'), 'c'), 2);
});

test('hoàn tác, làm lại, và bỏ nhánh cũ khi sửa tiếp', () => {
  const u = new M.UndoStack({ n: 0 });
  u.push({ n: 1 });
  assert.equal(u.push({ n: 1 }), false);
  u.push({ n: 2 });
  assert.deepEqual(u.undo(), { n: 1 });
  assert.deepEqual(u.redo(), { n: 2 });
  u.undo();
  u.push({ n: 3 });
  assert.equal(u.canRedo, false);
  u.undo(); u.undo();
  assert.equal(u.undo(), null);
});

test('lịch sử chỉ giữ vùng đã chọn, nét vẽ dời theo', () => {
  const doc = { ...M.emptyDoc(800, 600, 1), crop: { x: 100, y: 50, w: 200, h: 100 }, shapes: [{ id: 'a', type: 'line', x1: 110, y1: 60, x2: 120, y2: 70 }] };
  const out = M.croppedDoc(doc);
  assert.deepEqual(out.crop, { x: 0, y: 0, w: 200, h: 100 });
  assert.equal(out.shapes[0].x1, 10);
  assert.deepEqual(M.outputSize({ ...doc, scale: 0.5, beauty: { on: true, padding: 10 } }), { w: 110, h: 60 });
});

test('tên file theo ngày giờ, bỏ ký tự cấm, không ghi đè', () => {
  const d = new Date(2026, 0, 5, 7, 8, 9);
  assert.equal(formatName('A_{yyyy}-{MM}-{dd}_{HH}{mm}{ss}', d), 'A_2026-01-05_070809');
  assert.equal(formatName('../x:y?', d), '..-x-y-');
  assert.equal(formatName('...', d), 'Chup');
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'a.png'), '');
  assert.equal(path.basename(uniquePath(dir, 'a', 'png')), 'a (2).png');
});

test('PDF đúng cấu trúc, điểm ảnh trong suốt thành nền trắng', () => {
  const pdf = buildPdf({ rgba: Uint8Array.from([255, 0, 0, 255, 0, 0, 0, 0]), width: 2, height: 1, unit: 2 });
  const s = pdf.toString('latin1');
  assert.match(s, /MediaBox \[0 0 0\.75 0\.38\]/);
  const xref = Number(s.match(/startxref\n(\d+)/)[1]);
  assert.equal(s.slice(xref, xref + 4), 'xref');
  [...s.matchAll(/^(\d{10}) 00000 n/gm)].forEach((m, i) => assert.ok(s.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)));
  const start = s.indexOf('stream\n', s.indexOf('/Image')) + 7;
  const len = Number(s.match(/FlateDecode \/Length (\d+)/)[1]);
  assert.deepEqual([...zlib.inflateSync(pdf.subarray(start, start + len))], [255, 0, 0, 255, 255, 255]);
  assert.throws(() => buildPdf({ rgba: new Uint8Array(3), width: 1, height: 1 }));
});

test('cài đặt: bỏ qua giá trị sai, giữ được sau khi mở lại', () => {
  const base = defaults({ platform: 'win32', picturesDir: '/p' });
  const m = merge(base, { format: 'exe', quality: 500, delaySeconds: 5, style: { width: 'to', color: '#000000' }, la: 1 });
  assert.equal(m.format, 'png');
  assert.equal(m.quality, 92);
  assert.equal(m.delaySeconds, 5);
  assert.equal(m.style.width, 4);
  assert.equal(m.style.color, '#000000');
  assert.equal('la' in m, false);
  assert.equal(defaults({ platform: 'darwin' }).shortcuts.region, 'Alt+Shift+1');
  const file = path.join(tmp(), 'sub', 's.json');
  new Settings(file).update({ format: 'webp' });
  assert.equal(new Settings(file).data.format, 'webp');
  fs.writeFileSync(file, '{hỏng');
  const log = console.error;
  console.error = () => {};
  assert.equal(new Settings(file).data.format, 'png');
  console.error = log;
});

test('lịch sử: thêm, sửa, dọn ảnh cũ, chặn mã lạ', async () => {
  const h = new historyModule.History(path.join(tmp(), 'h'));
  assert.deepEqual(await h.list(), []);
  const b = Buffer.from('x');
  const ids = [];
  for (let i = 0; i < 3; i++) {
    ids.push(await h.add({ base: b, result: b, thumb: b, doc: { i }, name: `n${i}`, width: 1, height: 1 }));
    await new Promise((r) => { setTimeout(r, 3); });
  }
  await h.update(ids[0], { meta: { text: 'xin chào' } });
  assert.equal((await h.meta(ids[0])).name, 'n0');
  assert.deepEqual((await h.list()).map((m) => m.id), [...ids].reverse());
  await h.prune(1, new Set([ids[0]]));
  assert.deepEqual((await h.list()).map((m) => m.id), [ids[2], ids[0]]);
  assert.equal((await h.load(ids[2])).doc.i, 2);
  assert.throws(() => h.folder('../../etc'));
});
