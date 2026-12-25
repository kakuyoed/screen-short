const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const on = (channel) => (fn) => ipcRenderer.on(channel, (_e, ...args) => fn(...args));

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  init: call('init'),
  closeWindow: call('window:close'),
  reportError: call('error:show'),

  // Màn hình chụp
  overlayPainted: call('overlay:painted'),
  overlayClaim: call('overlay:claim'),
  overlayHide: call('overlay:hide'),
  overlayDone: call('overlay:done'),
  onOverlayLocked: on('overlay:locked'),

  // Chọn cửa sổ
  windowsList: call('windows:list'),
  windowsPick: call('windows:pick'),

  // Kết quả
  copyImage: call('image:copy'),
  copyText: call('text:copy'),
  askSavePath: call('file:ask'),
  writeFile: call('file:write'),
  revealFile: call('file:reveal'),
  recognize: call('ocr:run'),
  openText: call('ocr:open'),

  // Lịch sử
  historyAdd: call('history:add'),
  historyUpdate: call('history:update'),
  historyLoad: call('history:load'),
  historyResult: call('history:result'),
  historyThumb: call('history:thumb'),
  historyList: call('history:list'),
  historyRemove: call('history:remove'),
  historyEdit: call('history:edit'),
  onHistoryChanged: on('history:changed'),
  startDrag: (id) => ipcRenderer.send('drag:start', id),
  onFlush: on('editor:flush'),

  // Cài đặt
  settingsGet: call('settings:get'),
  settingsSet: call('settings:set'),
  settingsPickDir: call('settings:pick-dir'),
  shortcutsPause: call('shortcuts:pause'),
  capture: call('capture'),
});
