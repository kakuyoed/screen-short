const { desktopCapturer, screen } = require('electron');

const pixelSize = (d) => ({
  width: Math.round(d.size.width * d.scaleFactor),
  height: Math.round(d.size.height * d.scaleFactor),
});

/** Chụp mọi màn hình ở độ phân giải thật. */
async function grabScreens() {
  const displays = screen.getAllDisplays();
  const bySize = new Map();
  const shots = [];
  for (const [index, display] of displays.entries()) {
    const size = pixelSize(display);
    const key = `${size.width}x${size.height}`;
    if (!bySize.has(key)) bySize.set(key, await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size }));
    const sources = bySize.get(key);
    const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[index];
    if (!source || source.thumbnail.isEmpty()) continue;
    const actual = source.thumbnail.getSize();
    shots.push({
      display,
      width: actual.width,
      height: actual.height,
      bitmap: source.thumbnail.toBitmap(), // BGRA
    });
  }
  if (!shots.length) throw new Error('Không chụp được màn hình nào');
  return shots;
}

async function listWindows(excludeIds) {
  const sources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: { width: 480, height: 300 },
    fetchWindowIcons: false,
  });
  return sources
    .filter((s) => !excludeIds.has(s.id) && !s.thumbnail.isEmpty())
    .map((s) => ({ id: s.id, name: s.name, thumb: s.thumbnail.toDataURL() }));
}

/** size là kích thước thật của cửa sổ, nếu không ảnh sẽ bị phóng to và mờ. */
async function grabWindow(id, size) {
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: size });
  const source = sources.find((s) => s.id === id);
  if (!source || source.thumbnail.isEmpty()) return null;
  return { name: source.name, png: source.thumbnail.toPNG(), ...source.thumbnail.getSize() };
}

module.exports = { grabScreens, listWindows, grabWindow, pixelSize };
