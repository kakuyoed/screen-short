import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import * as M from '../src/renderer/core/model.js';
import { buildPdf } from '../src/renderer/core/pdf.js';

const style = { color: '#e5342b', width: 4, fill: false, fontSize: 22, textStyle: 'plain', stepSize: 16, hlColor: '#ffe14d', hlWidth: 20, blurMode: 'pixel', blurAmount: 12 };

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

test('PDF đúng cấu trúc, điểm ảnh trong suốt thành nền trắng', async () => {
  const pdf = Buffer.from(await buildPdf({ rgba: Uint8Array.from([255, 0, 0, 255, 0, 0, 0, 0]), width: 2, height: 1, unit: 2 }));
  const s = pdf.toString('latin1');
  assert.match(s, /MediaBox \[0 0 0\.75 0\.38\]/);
  const xref = Number(s.match(/startxref\n(\d+)/)[1]);
  assert.equal(s.slice(xref, xref + 4), 'xref');
  [...s.matchAll(/^(\d{10}) 00000 n/gm)].forEach((m, i) => assert.ok(s.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)));
  const start = s.indexOf('stream\n', s.indexOf('/Image')) + 7;
  const len = Number(s.match(/FlateDecode \/Length (\d+)/)[1]);
  assert.deepEqual([...zlib.inflateSync(pdf.subarray(start, start + len))], [255, 0, 0, 255, 255, 255]);
  await assert.rejects(buildPdf({ rgba: new Uint8Array(3), width: 1, height: 1 }));
});

test('gói dữ liệu gửi sang phần chạy nền mở lại được', async () => {
  globalThis.window = { __TAURI__: { core: {}, event: {} }, addEventListener() {} };
  const { pack, unpack } = await import('../src/renderer/core/api.js');
  const { a, blobs } = unpack(pack({ a: 'đ' }, [Uint8Array.of(1, 2), new Uint8Array(0), Uint8Array.of(3)]));
  assert.equal(a, 'đ');
  assert.deepEqual(blobs.map((b) => [...b]), [[1, 2], [], [3]]);
});
