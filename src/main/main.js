const {
  app, BrowserWindow, ClipboardItem, Menu, Tray, clipboard, dialog, globalShortcut, ipcMain,
  nativeImage, screen, session, shell, systemPreferences, desktopCapturer,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { Settings, FORMATS, MODES } = require('./settings');
const { formatName, uniquePath, buildPdf } = require('./files');
const { History } = require('./history');
const { grabScreens, listWindows, grabWindow, pixelSize } = require('./capture');
const ocr = require('./ocr');

const isMac = process.platform === 'darwin';
const assets = path.join(__dirname, '..', '..', 'assets');
const pages = path.join(__dirname, '..', 'renderer', 'pages');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const MODE_LABELS = {
  region: 'Chụp vùng chọn',
  screen: 'Chụp toàn màn hình',
  window: 'Chụp cửa sổ',
  repeat: 'Chụp lại vùng cũ',
  delay: 'Chụp hẹn giờ',
  ocr: 'Lấy chữ trong ảnh',
};

let settings;
let history;
let tray;
let quitting = false;
let shortcutErrors = [];
let session_ = null; // lần chụp đang diễn ra
const windows = new Map(); // webContents.id -> { win, kind, data }
const singles = new Map(); // cửa sổ chỉ mở một bản: settings, history, picker...
const saveTokens = new Map();

// ---------------------------------------------------------------- Cửa sổ

function openWindow(kind, options, data = {}) {
  const win = new BrowserWindow({
    show: false,
    title: 'Screen Short',
    icon: path.join(assets, 'icon.png'),
    ...options,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  const id = win.webContents.id;
  windows.set(id, { win, kind, data });
  win.on('closed', () => windows.delete(id));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(pages, `${kind}.html`));
  return win;
}

function openSingle(kind, options, data) {
  const existing = singles.get(kind);
  if (existing && !existing.isDestroyed()) {
    existing.show();
    existing.focus();
    return existing;
  }
  const win = openWindow(kind, options, data);
  singles.set(kind, win);
  win.once('ready-to-show', () => { win.show(); focusApp(win); });
  win.on('closed', () => singles.delete(kind));
  return win;
}

function focusApp(win) {
  if (isMac) app.focus({ steal: true });
  win.focus();
}

const openSettings = (data) => openSingle('settings', { width: 640, height: 720, minWidth: 520, minHeight: 480 }, data);
const openHistory = () => openSingle('history', { width: 960, height: 680, minWidth: 560, minHeight: 400 });

const editors = () => [...windows.values()].filter((w) => w.kind === 'editor');

function openEditor(historyId) {
  const existing = editors().find((w) => w.data.historyId === historyId);
  if (existing) {
    existing.win.show();
    focusApp(existing.win);
    return;
  }
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const win = openWindow('editor', {
    width: Math.min(1240, area.width - 40),
    height: Math.min(820, area.height - 40),
    minWidth: 760,
    minHeight: 480,
  }, { historyId });
  win.once('ready-to-show', () => { win.show(); focusApp(win); });
  // Lưu nốt thay đổi rồi mới đóng
  let flushed = false;
  win.on('close', (e) => {
    if (flushed) return;
    e.preventDefault();
    flushed = true;
    const finish = () => {
      if (!win.isDestroyed()) win.destroy();
      if (quitting) app.quit();
    };
    windows.get(win.webContents.id).finish = finish;
    win.webContents.send('editor:flush');
    setTimeout(finish, 5000);
  });
}

function openToast(historyId, savedPath) {
  singles.get('toast')?.destroy();
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const width = 280;
  const height = 230;
  const win = openWindow('toast', {
    width, height,
    x: area.x + area.width - width - 16,
    y: area.y + area.height - height - 16,
    frame: false, resizable: false, skipTaskbar: true, alwaysOnTop: true,
    minimizable: false, maximizable: false, fullscreenable: false,
  }, { historyId, savedPath });
  singles.set('toast', win);
  win.setAlwaysOnTop(true, 'floating');
  win.once('ready-to-show', () => win.showInactive());
  win.on('closed', () => { if (singles.get('toast') === win) singles.delete('toast'); });
}

function showError(message, err) {
  console.error(message, err);
  dialog.showErrorBox('Screen Short', `${message}\n\n${err?.message ?? ''}`.trim());
}

// ---------------------------------------------------------------- Chụp

async function hasScreenPermission() {
  if (!isMac || systemPreferences.getMediaAccessStatus('screen') === 'granted') return true;
  // Gọi thử một lần để macOS thêm app vào danh sách cấp quyền
  await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }).catch(() => {});
  const { response } = await dialog.showMessageBox({
    type: 'info',
    message: 'Screen Short cần quyền ghi màn hình',
    detail: 'Mở Cài đặt hệ thống > Quyền riêng tư & Bảo mật > Ghi màn hình, bật Screen Short rồi mở lại app.',
    buttons: ['Mở cài đặt', 'Để sau'],
  });
  if (response === 0) shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
  return false;
}

async function countdown(seconds) {
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const win = openWindow('countdown', {
    width: 160, height: 160,
    x: Math.round(area.x + area.width / 2 - 80), y: area.y + 40,
    frame: false, transparent: true, resizable: false, skipTaskbar: true,
    alwaysOnTop: true, focusable: false, hasShadow: false,
  }, { seconds });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true);
  win.once('ready-to-show', () => win.showInactive());
  let cancelled = false;
  globalShortcut.register('Escape', () => { cancelled = true; });
  try {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end && !cancelled) await wait(50);
  } finally {
    globalShortcut.unregister('Escape');
    win.destroy();
  }
  await wait(120); // chờ cửa sổ đếm ngược biến mất hẳn
  return !cancelled;
}

async function startCapture(mode) {
  if (session_ || !MODES.includes(mode)) return;
  session_ = { overlays: [] };
  try {
    if (!(await hasScreenPermission())) return endCapture();
    singles.get('toast')?.destroy();
    if (mode === 'window') {
      endCapture();
      openSingle('picker', { width: 900, height: 640, minWidth: 480, minHeight: 360 });
      return;
    }
    if (mode === 'delay' && !(await countdown(settings.data.delaySeconds))) return endCapture();
    openOverlays(mode, await grabScreens());
  } catch (err) {
    endCapture();
    showError('Không chụp được màn hình.', err);
  }
}

function openOverlays(mode, shots) {
  const cursorDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;
  let last = mode === 'repeat' ? settings.data.lastRegion : null;
  if (last && !shots.some((s) => s.display.id === last.displayId)) last = null;
  const activeId = last ? last.displayId : cursorDisplay;

  for (const shot of shots) {
    const { bounds, id } = shot.display;
    let region = null;
    if (id === activeId && mode === 'screen') region = { x: 0, y: 0, width: bounds.width, height: bounds.height };
    if (id === activeId && last) region = last;
    const win = openWindow('overlay', {
      ...bounds,
      frame: false, thickFrame: false, roundedCorners: false, hasShadow: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, alwaysOnTop: true, enableLargerThanScreen: true,
      backgroundColor: '#000000',
    }, {
      mode, region,
      locked: Boolean((mode === 'screen' || last) && id !== activeId),
      width: shot.width, height: shot.height, bitmap: shot.bitmap,
      displayId: id, displayWidth: bounds.width,
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    if (isMac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    win.setBounds(bounds);
    win.isActive = id === activeId;
    win.webContents.on('render-process-gone', () => endCapture());
    win.webContents.on('did-fail-load', () => endCapture());
    win.on('closed', () => {
      // Đóng bằng Alt+F4 cũng phải gỡ hết các lớp phủ
      if (session_?.overlays.includes(win)) endCapture();
    });
    session_.overlays.push(win);
  }
}

function endCapture() {
  const overlays = session_?.overlays ?? [];
  session_ = null;
  for (const win of overlays) if (!win.isDestroyed()) win.destroy();
}

// ---------------------------------------------------------------- Phím tắt và khay hệ thống

function registerShortcuts() {
  globalShortcut.unregisterAll();
  shortcutErrors = [];
  const used = new Set();
  for (const mode of MODES) {
    const key = settings.data.shortcuts[mode];
    if (!key) continue;
    let ok = false;
    try {
      ok = !used.has(key) && globalShortcut.register(key, () => startCapture(mode));
    } catch { /* tổ hợp phím sai cú pháp */ }
    used.add(key);
    if (!ok) shortcutErrors.push(mode);
  }
}

function buildTray() {
  if (!tray) {
    const icon = nativeImage.createFromPath(path.join(assets, isMac ? 'trayTemplate.png' : 'tray.png'));
    if (isMac) icon.setTemplateImage(true);
    tray = new Tray(icon);
    tray.setToolTip('Screen Short');
    if (!isMac) tray.on('click', () => startCapture('region'));
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    ...MODES.map((mode) => ({
      label: mode === 'delay' ? `${MODE_LABELS.delay} ${settings.data.delaySeconds} giây` : MODE_LABELS[mode],
      accelerator: shortcutErrors.includes(mode) ? undefined : settings.data.shortcuts[mode] || undefined,
      registerAccelerator: false,
      // Chờ menu đóng để không dính vào ảnh
      click: () => setTimeout(() => startCapture(mode), 250),
    })),
    { type: 'separator' },
    { label: 'Lịch sử ảnh', click: openHistory },
    { label: 'Mở thư mục lưu', click: () => { fs.mkdirSync(settings.data.saveDir, { recursive: true }); shell.openPath(settings.data.saveDir); } },
    { label: 'Cài đặt', click: () => openSettings() },
    { type: 'separator' },
    { label: 'Thoát', click: () => app.quit() },
  ]));
}

function applyLoginItem() {
  if (app.isPackaged && process.platform !== 'linux') {
    app.setLoginItemSettings({ openAtLogin: settings.data.openAtLogin, args: ['--hidden'] });
  }
}

// ---------------------------------------------------------------- IPC

/** Chỉ nhận lệnh từ cửa sổ do app mở. */
function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    const ctx = windows.get(event.sender.id);
    if (!ctx || event.senderFrame !== event.sender.mainFrame) throw new Error('Không được phép');
    return fn(ctx, ...args);
  });
}

function historyChanged() {
  for (const w of windows.values()) if (w.kind === 'history') w.win.webContents.send('history:changed');
}

async function copyPng(bytes) {
  if (nativeImage.createFromBuffer(Buffer.from(bytes)).isEmpty()) throw new Error('Ảnh không hợp lệ');
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) })]);
}

async function addHistory(item) {
  const id = await history.add({ name: formatName(settings.data.filePattern), ...item });
  await history.prune(settings.data.historyLimit, new Set([id, ...editors().map((w) => w.data.historyId)]));
  historyChanged();
  return id;
}

handle('init', (ctx) => {
  const data = { ...ctx.data, settings: settings.data };
  delete ctx.data.bitmap; // ảnh màn hình khá nặng, chỉ gửi một lần
  return data;
});
handle('window:close', ({ win, finish }) => (finish ? finish() : win.close()));
handle('error:show', (_ctx, message, detail) => showError(String(message), { message: String(detail ?? '') }));

handle('overlay:painted', ({ win }) => {
  win.show();
  if (win.isActive) focusApp(win);
});
handle('overlay:claim', ({ win }) => {
  for (const other of session_?.overlays ?? []) if (other !== win) other.webContents.send('overlay:locked');
});
handle('overlay:hide', () => {
  for (const win of session_?.overlays ?? []) win.hide();
});
handle('overlay:done', (ctx, { region, historyId, savedPath, toast, edit, text } = {}) => {
  if (region) settings.update({ lastRegion: { displayId: ctx.data.displayId, ...region } });
  endCapture();
  if (!historyId && !text) return; // có lỗi và đã báo rồi
  if (edit) openEditor(historyId);
  else if (text) openWindowForText(text, historyId);
  else if (toast && settings.data.showToast) openToast(historyId, savedPath);
});

handle('windows:list', () => {
  const own = new Set(BrowserWindow.getAllWindows().map((w) => w.getMediaSourceId()));
  return listWindows(own);
});
handle('windows:pick', async ({ win }, id, size) => {
  const display = screen.getDisplayMatching(win.getBounds());
  const valid = size && size.width > 0 && size.height > 0 && size.width <= 16384 && size.height <= 16384;
  // Ẩn đi để không che cửa sổ cần chụp
  win.hide();
  await wait(200);
  const shot = await grabWindow(id, valid ? size : pixelSize(display));
  if (!shot) {
    win.show();
    return false;
  }
  const { width, height } = shot;
  const doc = { v: 1, unit: display.scaleFactor, crop: { x: 0, y: 0, w: width, h: height }, shapes: [], beauty: null, scale: 1 };
  const thumb = nativeImage.createFromBuffer(shot.png).resize(width > height ? { width: Math.min(width, 480) } : { height: Math.min(height, 480) }).toPNG();
  const historyId = await addHistory({ base: shot.png, result: shot.png, thumb, doc, width, height });
  await copyPng(shot.png);
  win.close();
  openEditor(historyId);
  return true;
});

handle('image:copy', (_ctx, bytes) => copyPng(bytes));
handle('text:copy', (_ctx, text) => clipboard.writeText(String(text)));

handle('file:ask', async (ctx, name) => {
  const { saveDir, format, filePattern } = settings.data;
  fs.mkdirSync(saveDir, { recursive: true });
  const order = [format, ...FORMATS.filter((f) => f !== format)];
  const labels = { png: 'Ảnh PNG', jpg: 'Ảnh JPG', webp: 'Ảnh WebP', pdf: 'Tài liệu PDF' };
  const options = {
    title: 'Lưu ảnh',
    defaultPath: path.join(saveDir, `${name || formatName(filePattern)}.${format}`),
    filters: order.map((f) => ({ name: labels[f], extensions: f === 'jpg' ? ['jpg', 'jpeg'] : [f] })),
  };
  const result = ctx.win.isVisible() ? await dialog.showSaveDialog(ctx.win, options) : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) return null;
  let file = result.filePath;
  let ext = path.extname(file).slice(1).toLowerCase().replace('jpeg', 'jpg');
  if (!FORMATS.includes(ext)) {
    ext = format;
    // Hộp thoại chưa hỏi ghi đè cho tên có thêm đuôi, nên tự tránh trùng
    file = uniquePath(path.dirname(file), path.basename(file), ext);
  }
  const token = `${Date.now()}-${Math.random()}`;
  saveTokens.set(token, { file, ext });
  return { token, format: ext };
});
handle('file:write', async (_ctx, { token, name, format, bytes, raw }) => {
  let file;
  if (token) {
    const saved = saveTokens.get(token);
    saveTokens.delete(token);
    if (!saved || saved.ext !== format) throw new Error('Phiên lưu đã hết hạn');
    file = saved.file;
  } else {
    if (!FORMATS.includes(format)) throw new Error('Định dạng không hỗ trợ');
    fs.mkdirSync(settings.data.saveDir, { recursive: true });
    file = uniquePath(settings.data.saveDir, formatName(name || settings.data.filePattern), format);
  }
  await fs.promises.writeFile(file, format === 'pdf' ? buildPdf(raw) : Buffer.from(bytes));
  return file;
});
handle('file:reveal', (ctx) => { if (ctx.data.savedPath) shell.showItemInFolder(ctx.data.savedPath); });

function openWindowForText(bytes, historyId) {
  const win = openWindow('text', { width: 520, height: 460, minWidth: 360, minHeight: 280 }, { png: bytes, historyId });
  win.once('ready-to-show', () => { win.show(); focusApp(win); });
}
handle('ocr:open', (ctx, bytes) => openWindowForText(bytes, ctx.data.historyId));
handle('ocr:run', async (ctx) => {
  const result = await ocr.recognize(ctx.data.png);
  if (ctx.data.historyId && result.text) {
    await history.update(ctx.data.historyId, { meta: { text: result.text } }).catch(() => {});
    historyChanged();
  }
  return result;
});

handle('history:add', (_ctx, item) => addHistory({
  base: Buffer.from(item.base), result: Buffer.from(item.result), thumb: Buffer.from(item.thumb),
  doc: item.doc, width: item.width, height: item.height,
}));
handle('history:update', async (ctx, { doc, result, thumb, width, height }) => {
  await history.update(ctx.data.historyId, {
    doc,
    result: result && Buffer.from(result),
    thumb: thumb && Buffer.from(thumb),
    meta: result ? { width, height } : undefined,
  });
  if (result) historyChanged();
});
handle('history:load', (ctx) => history.load(ctx.data.historyId));
handle('history:result', async (_ctx, id) => ({ bytes: await history.read(id, 'result.png'), meta: await history.meta(id), doc: JSON.parse(await history.read(id, 'doc.json')) }));
handle('history:thumb', (_ctx, id) => history.read(id, 'thumb.png'));
handle('history:list', () => history.list());
handle('history:remove', async (ctx, ids) => {
  const { response } = await dialog.showMessageBox(ctx.win, {
    type: 'warning',
    message: ids.length > 1 ? `Xóa ${ids.length} ảnh khỏi lịch sử?` : 'Xóa ảnh này khỏi lịch sử?',
    detail: 'File bạn đã lưu ra ngoài không bị ảnh hưởng.',
    buttons: ['Xóa', 'Giữ lại'], defaultId: 1, cancelId: 1,
  });
  if (response !== 0) return false;
  for (const w of editors()) if (ids.includes(w.data.historyId)) w.win.destroy();
  await Promise.all(ids.map((id) => history.remove(id)));
  historyChanged();
  return true;
});
handle('history:edit', (_ctx, id) => { history.folder(id); openEditor(id); });

ipcMain.on('drag:start', (event, id) => {
  if (!windows.has(event.sender.id)) return;
  try {
    const meta = JSON.parse(fs.readFileSync(history.file(id, 'meta.json'), 'utf8'));
    const dir = path.join(app.getPath('temp'), 'screen-short');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${formatName(meta.name)}.png`);
    fs.copyFileSync(history.file(id, 'result.png'), file);
    const icon = nativeImage.createFromPath(history.file(id, 'thumb.png')).resize({ width: 128 });
    event.sender.startDrag({ file, icon });
  } catch (err) {
    console.error('Không kéo được ảnh:', err);
  }
});

const settingsView = () => ({ settings: settings.data, shortcutErrors, labels: MODE_LABELS, version: app.getVersion() });
handle('settings:get', settingsView);
handle('settings:set', (_ctx, patch) => {
  const before = settings.data;
  settings.update(patch);
  if ('shortcuts' in patch) registerShortcuts();
  if ('shortcuts' in patch || 'delaySeconds' in patch) buildTray();
  if (before.openAtLogin !== settings.data.openAtLogin) applyLoginItem();
  return settingsView();
});
handle('settings:pick-dir', async (ctx) => {
  const { filePaths } = await dialog.showOpenDialog(ctx.win, { properties: ['openDirectory', 'createDirectory'], defaultPath: settings.data.saveDir });
  if (filePaths[0]) settings.update({ saveDir: filePaths[0] });
  return settingsView();
});
handle('shortcuts:pause', (_ctx, paused) => { if (paused) globalShortcut.unregisterAll(); else registerShortcuts(); });
handle('capture', (_ctx, mode) => startCapture(mode));

// ---------------------------------------------------------------- Vòng đời app

const captureArg = (argv) => argv.find((a) => a.startsWith('--capture='))?.slice('--capture='.length);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const mode = captureArg(argv);
    if (mode) startCapture(mode);
    else openHistory();
  });
  app.on('activate', () => { if (!session_ && ![...windows.values()].some((w) => w.win.isVisible())) openHistory(); });
  app.on('window-all-closed', () => { /* vẫn chạy ngầm ở khay hệ thống */ });
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => { globalShortcut.unregisterAll(); ocr.shutdown(); });

  app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId('com.kakuyoed.screenshort');
    if (isMac) app.setActivationPolicy('accessory');
    Menu.setApplicationMenu(isMac ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
    // Chỉ cửa sổ chọn cửa sổ mới cần đọc luồng màn hình (để biết kích thước thật)
    const allowed = (wc, permission) => ['media', 'display-capture'].includes(permission) && windows.get(wc?.id)?.kind === 'picker';
    session.defaultSession.setPermissionRequestHandler((wc, permission, done) => done(allowed(wc, permission)));
    session.defaultSession.setPermissionCheckHandler((wc, permission) => allowed(wc, permission));

    settings = new Settings(path.join(app.getPath('userData'), 'settings.json'), { picturesDir: app.getPath('pictures') });
    history = new History(path.join(app.getPath('userData'), 'history'));
    registerShortcuts();
    buildTray();
    applyLoginItem();

    const mode = captureArg(process.argv);
    if (mode) startCapture(mode);
    else if (!settings.data.welcomed) {
      settings.update({ welcomed: true });
      openSettings({ welcome: true });
    }
  }).catch((err) => { showError('App không khởi động được.', err); app.quit(); });
}
