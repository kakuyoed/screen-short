// Cầu nối giữa giao diện và phần chạy nền (Rust).

const { invoke: send } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

/** Lỗi từ phần chạy nền là chuỗi, đổi thành Error để dùng .message như bình thường. */
const invoke = async (...args) => {
  try {
    return await send(...args);
  } catch (err) {
    throw err instanceof Error ? err : new Error(String(err));
  }
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** [độ dài JSON: u32][JSON][khối 1][khối 2]... */
export function pack(meta, blobs = []) {
  const json = encoder.encode(JSON.stringify({ ...meta, sizes: blobs.map((b) => b.byteLength) }));
  const out = new Uint8Array(4 + json.length + blobs.reduce((n, b) => n + b.byteLength, 0));
  new DataView(out.buffer).setUint32(0, json.length, true);
  out.set(json, 4);
  let at = 4 + json.length;
  for (const b of blobs) {
    out.set(b, at);
    at += b.byteLength;
  }
  return out;
}

export function unpack(data) {
  const bytes = new Uint8Array(data);
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
  const meta = JSON.parse(decoder.decode(bytes.subarray(4, 4 + size)));
  let at = 4 + size;
  const blobs = meta.sizes.map((n) => bytes.subarray(at, (at += n)));
  return { ...meta, blobs };
}

async function historyImage(command, args) {
  const { doc, meta, blobs } = unpack(await invoke(command, args));
  return { doc, meta, bytes: blobs[0] };
}

export const api = {
  platform: 'win32',

  async init() {
    const data = await invoke('init');
    api.platform = data.platform;
    return data;
  },
  /** Trang đã vẽ xong, hiện cửa sổ lên. */
  async ready() {
    await invoke('page_ready');
    performance.mark('shown');
    document.body.dataset.ready = 'true';
  },
  closeWindow: () => invoke('close_window'),
  reportError: (message, detail) => invoke('report_error', { message, detail: String(detail ?? '') }),
  windowBlob: async () => new Uint8Array(await invoke('window_blob')),

  overlayClaim: () => invoke('overlay_claim'),
  overlayHide: () => invoke('overlay_hide'),
  overlayDone: ({ text, ...done } = {}) => invoke('overlay_done', pack(done, text ? [text] : [])),
  onOverlayLocked: (fn) => listen('overlay:locked', fn),

  async windowsList() {
    const { list, blobs } = unpack(await invoke('windows_list'));
    return list.map((w, i) => ({ ...w, thumb: blobs[i] }));
  },
  windowsPick: (id) => invoke('windows_pick', { id }),

  copyImage: (png) => invoke('copy_image', png),
  copyText: (text) => invoke('copy_text', { text }),
  askSavePath: (name) => invoke('ask_save_path', { name }),
  writeFile: ({ bytes, ...meta }) => invoke('write_file', pack(meta, [bytes])),
  revealFile: () => invoke('reveal_file'),
  openText: (png) => invoke('open_text', png),
  textFound: (text) => invoke('text_found', { text }),

  historyAdd: ({ base, result, thumb, ...meta }) => invoke('history_add', pack(meta, [base, result, thumb])),
  historyUpdate: ({ result, thumb, ...meta }) => invoke('history_update', pack(meta, result ? [result, thumb] : [])),
  historyLoad: () => historyImage('history_load'),
  historyResult: (id) => historyImage('history_result', { id }),
  historyThumb: async (id) => new Uint8Array(await invoke('history_thumb', { id })),
  historyList: () => invoke('history_list'),
  historyRemove: (ids) => invoke('history_remove', { ids }),
  historyEdit: (id) => invoke('history_edit', { id }),
  onHistoryChanged: (fn) => listen('history:changed', fn),
  startDrag: (id) => invoke('start_drag', { id }),
  onFlush: (fn) => listen('editor:flush', fn),

  settingsGet: () => invoke('settings_get'),
  settingsSet: (patch) => invoke('settings_set', { patch }),
  settingsPickDir: () => invoke('settings_pick_dir'),
  shortcutsPause: (paused) => invoke('shortcuts_pause', { paused }),
  capture: (mode) => invoke('capture', { mode }),
};

// Bỏ các thói quen của trình duyệt: menu chuột phải, tải lại trang, in, tìm, thu phóng
window.addEventListener('contextmenu', (e) => { if (!e.target.closest('textarea, input')) e.preventDefault(); });
window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  const reload = e.key === 'F5' || (mod && e.code === 'KeyR');
  if (reload || ['F3', 'F7'].includes(e.key) || (mod && ['KeyP', 'KeyF', 'KeyG', 'KeyJ', 'KeyU'].includes(e.code))) e.preventDefault();
}, true);
