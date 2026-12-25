import { api } from './api.js';
import { icon } from './icons.js';

export const TOOLS = {
  select: ['Chọn và di chuyển', 'V'],
  crop: ['Cắt ảnh', 'C'],
  arrow: ['Mũi tên', 'A'],
  rect: ['Khung', 'R'],
  ellipse: ['Hình tròn', 'O'],
  line: ['Đường thẳng', 'L'],
  pen: ['Bút vẽ', 'P'],
  highlight: ['Highlight', 'H'],
  text: ['Chữ', 'T'],
  step: ['Số bước', 'N'],
  blur: ['Làm mờ, che', 'B'],
  spotlight: ['Đèn rọi', 'S'],
};
const COLORS = ['#e5342b', '#f08c1a', '#ffe14d', '#2fa84f', '#0b84ff', '#8a4fd3', '#1b1d21', '#ffffff'];
const RANGES = {
  width: ['Độ dày', 1, 40],
  size: ['Cỡ', 8, 96],
  amount: ['Mức', 4, 40],
};
const CHOICES = {
  mode: [['pixel', 'Ô vuông'], ['blur', 'Mờ'], ['solid', 'Che kín']],
  textStyle: [['plain', 'Trơn'], ['outline', 'Viền'], ['box', 'Nền']],
};
const PROPS = {
  arrow: ['color', 'width'], line: ['color', 'width'], pen: ['color', 'width'], highlight: ['color', 'width'],
  rect: ['color', 'width', 'fill'], ellipse: ['color', 'width', 'fill'],
  text: ['color', 'size', 'textStyle'], step: ['color', 'size'],
  blur: ['mode', 'amount'], spotlight: [],
};

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'html') node.innerHTML = v; // chỉ dùng cho biểu tượng có sẵn
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== 'list') node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c != null));
  return node;
}

export function iconButton(name, label, key, onclick, extra = {}) {
  const tip = key ? `${label} (${key})` : label;
  const button = el('button', { type: 'button', className: 'icon-btn', html: icon(name), title: tip, onclick, ...extra });
  button.setAttribute('aria-label', label);
  return button;
}

/** Nút công cụ, tuỳ chọn nét vẽ, hoàn tác. */
export function createToolbar(editor, tools) {
  const buttons = new Map();
  const toolRow = el('div', { className: 'tools', role: 'toolbar' });
  for (const id of tools) {
    const [label, key] = TOOLS[id];
    const b = iconButton(id, label, key, () => editor.setTool(id));
    b.dataset.tool = id;
    buttons.set(id, b);
    toolRow.append(b);
  }
  const mod = api.platform === 'darwin' ? '⌘' : 'Ctrl+';
  const undo = iconButton('undo', 'Hoàn tác', `${mod}Z`, () => editor.undo());
  const redo = iconButton('redo', 'Làm lại', api.platform === 'darwin' ? '⇧⌘Z' : 'Ctrl+Y', () => editor.redo());
  toolRow.append(el('span', { className: 'sep' }), undo, redo);

  const options = el('div', { className: 'options' });
  let shown = '';
  let sync = [];

  function build(type) {
    sync = [];
    options.replaceChildren();
    for (const prop of PROPS[type] ?? []) {
      if (prop === 'color') options.append(colorPicker());
      else if (prop === 'fill') {
        const box = el('input', { type: 'checkbox', onchange: () => editor.setOption('fill', box.checked) });
        sync.push(() => { box.checked = editor.getOption('fill'); });
        options.append(el('label', { className: 'check' }, box, 'Tô kín'));
      } else if (RANGES[prop]) options.append(range(prop));
      else options.append(choice(prop));
    }
    if (type === 'spotlight') options.append(el('span', { className: 'hint' }, 'Kéo quanh chỗ cần chú ý, phần còn lại sẽ tối đi'));
  }

  function colorPicker() {
    const wrap = el('div', { className: 'colors', role: 'group' });
    wrap.setAttribute('aria-label', 'Màu');
    const swatches = COLORS.map((c) => {
      const b = el('button', { type: 'button', className: 'swatch', title: c, onclick: () => editor.setOption('color', c) });
      b.style.setProperty('--c', c);
      b.setAttribute('aria-label', `Màu ${c}`);
      return b;
    });
    const custom = el('input', {
      type: 'color', className: 'swatch custom', title: 'Màu khác',
      oninput: () => editor.setOption('color', custom.value, false),
      onchange: () => editor.setOption('color', custom.value),
    });
    sync.push(() => {
      const value = editor.getOption('color');
      swatches.forEach((b, i) => b.setAttribute('aria-pressed', String(COLORS[i] === value)));
      custom.value = value;
      custom.classList.toggle('active', !COLORS.includes(value));
    });
    wrap.append(...swatches, custom);
    return wrap;
  }

  function range(prop) {
    const [label, min, max] = RANGES[prop];
    const out = el('output');
    const input = el('input', {
      type: 'range', min, max, step: 1,
      oninput: () => editor.setOption(prop, Number(input.value), false),
      onchange: () => editor.setOption(prop, Number(input.value)),
    });
    sync.push(() => {
      const value = Math.round(editor.getOption(prop));
      if (Number(input.value) !== value) input.value = value;
      out.value = value;
      input.disabled = prop === 'amount' && editor.getOption('mode') === 'solid';
    });
    return el('label', { className: 'range' }, label, input, out);
  }

  function choice(prop) {
    const wrap = el('div', { className: 'segmented', role: 'group' });
    const items = CHOICES[prop].map(([value, label]) =>
      el('button', { type: 'button', onclick: () => editor.setOption(prop, value) }, label));
    sync.push(() => items.forEach((b, i) => b.setAttribute('aria-pressed', String(CHOICES[prop][i][0] === editor.getOption(prop)))));
    wrap.append(...items);
    return wrap;
  }

  function refresh() {
    for (const [id, b] of buttons) b.setAttribute('aria-pressed', String(editor.tool === id));
    undo.disabled = !editor.undoStack.canUndo;
    redo.disabled = !editor.undoStack.canRedo;
    const type = editor.optionType ?? '';
    if (type !== shown) {
      shown = type;
      build(type);
    }
    options.hidden = !type;
    if (type) sync.forEach((fn) => fn());
  }

  // Bấm nút không được lấy mất tiêu điểm của ô nhập chữ
  for (const row of [toolRow, options]) {
    row.addEventListener('mousedown', (e) => { if (!e.target.closest('input')) e.preventDefault(); });
  }
  editor.addEventListener('update', refresh);
  refresh();
  return { toolRow, options, refresh };
}
