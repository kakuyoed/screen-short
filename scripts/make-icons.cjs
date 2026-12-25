// Tạo lại biểu tượng: node scripts/make-icons.cjs (cần playwright)
const path = require('node:path');
const { chromium } = require('playwright');

const mark = (c) => `<g fill="none" stroke="${c}" stroke-width="58" stroke-linecap="round" stroke-linejoin="round">
<path d="M262 402V322a60 60 0 0160-60h80M622 262h80a60 60 0 0160 60v80M762 622v80a60 60 0 01-60 60h-80M402 762h-80a60 60 0 01-60-60v-80"/></g>
<path fill="${c}" d="M452 418l218 100-92 32-32 92z" transform="translate(-28 -16) scale(1.05)"/>`;
const app = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect x="80" y="80" width="864" height="864" rx="196" fill="#0b66e4"/>${mark('#fff')}</svg>`;
const glyph = (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="190 190 644 644">${mark(c)}</svg>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const [name, svg, size] of [
    ['icon', app, 1024], ['tray', app.replace('0 0 1024 1024', '70 70 884 884'), 16], ['tray@2x', app.replace('0 0 1024 1024', '70 70 884 884'), 32],
    ['trayTemplate', glyph('#000'), 18], ['trayTemplate@2x', glyph('#000'), 36],
  ]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    await page.screenshot({ path: path.join(__dirname, '..', 'assets', `${name}.png`), omitBackground: true });
  }
  await browser.close();
})();
