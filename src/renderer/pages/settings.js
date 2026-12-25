import { el } from '../core/toolbar.js';

const { api } = window;
const $ = (id) => document.getElementById(id);
const isMac = api.platform === 'darwin';
let view = await api.settingsGet();
const { welcome } = await api.init();

const pretty = (key) => (key
  ? key.split('+').map((k) => (isMac ? { Command: '⌘', Control: '⌃', Alt: '⌥', Shift: '⇧' } : { Control: 'Ctrl', Super: 'Win' })[k] ?? k).join(isMac ? ' ' : ' + ')
  : 'Chưa đặt');

const NAMED = {
  Space: 'Space', PrintScreen: 'PrintScreen', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backquote: '`',
};
function accelerator(e) {
  const key = NAMED[e.code] ?? e.code.match(/^(?:Key|Digit)(.)$/)?.[1] ?? e.code.match(/^F\d{1,2}$/)?.[0];
  if (!key) return null;
  const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && (isMac ? 'Command' : 'Super')].filter(Boolean);
  // Phím chữ đứng một mình sẽ chặn việc gõ bình thường
  const alone = key === 'PrintScreen' || /^F\d/.test(key);
  if (!alone && !mods.some((m) => m !== 'Shift')) return null;
  return [...mods, key].join('+');
}

let stopRecording = null;
function record(mode, button) {
  stopRecording?.();
  api.shortcutsPause(true);
  button.classList.add('recording');
  button.textContent = 'Nhấn phím…';
  const finish = async (key) => {
    stopRecording = null;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onUp, true);
    button.removeEventListener('blur', cancel);
    if (key === undefined) {
      await api.shortcutsPause(false);
      render();
    } else await set({ shortcuts: { ...view.settings.shortcuts, [mode]: key } });
  };
  const cancel = () => finish();
  const onKey = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') cancel();
    else if (e.key === 'Delete' || e.key === 'Backspace') finish('');
    else { const key = accelerator(e); if (key) finish(key); }
  };
  // Windows chỉ báo PrintScreen lúc nhả phím
  const onUp = (e) => { if (e.code === 'PrintScreen') finish(accelerator(e)); };
  stopRecording = cancel;
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onUp, true);
  button.addEventListener('blur', cancel);
}

async function set(patch) {
  view = await api.settingsSet(patch);
  render();
}

function render() {
  const { settings, labels, shortcutErrors, version } = view;
  $('shortcuts').replaceChildren(...Object.entries(labels).flatMap(([mode, label]) => {
    const failed = shortcutErrors.includes(mode);
    const button = el('button', { type: 'button', className: `field key${failed ? ' failed' : ''}` }, pretty(settings.shortcuts[mode]));
    button.setAttribute('aria-label', `Phím tắt ${label}: ${pretty(settings.shortcuts[mode])}`);
    button.onclick = () => record(mode, button);
    return [
      el('div', { className: 'line' }, el('span', {}, label), button),
      failed && el('p', { className: 'error' }, 'Phím này bị trùng hoặc app khác đang dùng. Bạn đặt phím khác nhé.'),
    ].filter(Boolean);
  }));
  $('saveDir').textContent = $('saveDir').title = settings.saveDir;
  for (const id of ['format', 'delaySeconds', 'filePattern', 'quality', 'historyLimit']) $(id).value = settings[id];
  $('quality').nextElementSibling.value = settings.quality;
  for (const id of ['copyOnSave', 'saveOnCopy', 'showToast', 'openAtLogin']) $(id).checked = settings[id];
  $('version').textContent = `Phiên bản ${version}`;
}

for (const id of ['copyOnSave', 'saveOnCopy', 'showToast', 'openAtLogin']) $(id).onchange = () => set({ [id]: $(id).checked });
for (const id of ['format', 'filePattern']) $(id).onchange = () => set({ [id]: $(id).value });
for (const id of ['delaySeconds', 'quality', 'historyLimit']) $(id).onchange = () => set({ [id]: Number($(id).value) });
$('quality').oninput = () => { $('quality').nextElementSibling.value = $('quality').value; };
$('pick').onclick = async () => { view = await api.settingsPickDir(); render(); };
$('login-line').hidden = api.platform === 'linux';
$('welcome').hidden = !welcome;
render();
document.body.dataset.ready = 'true';
