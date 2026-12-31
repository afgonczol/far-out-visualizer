// Electron wrapper: hears ALL system audio via WASAPI loopback (no tab-sharing picker),
// and keeps rendering even when other windows cover it.
const { app, BrowserWindow, Menu, session, desktopCapturer, ipcMain, screen } = require('electron');
const fs = require('fs'), path = require('path');

// Windows pauses rendering for windows that are fully covered; a visualizer must not.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let win = null;

/* ---- remember where the window was */
const boundsFile = () => path.join(app.getPath('userData'), 'window.json');
function loadBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(boundsFile(), 'utf8'));
    // only if it would still land on a connected screen
    const a = screen.getDisplayMatching(b).workArea;
    const seenW = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x), seenH = Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y);
    if (b.width >= 320 && b.height >= 200 && seenW > 120 && seenH > 80) return b;
  } catch (e) { /* first run */ }
  return { width: 1280, height: 720 };
}
function saveBounds() {
  try { fs.writeFileSync(boundsFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch (e) { /* not fatal */ }
}

/** start listening. The `true` stands in for the click that browsers insist on before capturing anything. */
function capture() {
  if (win && !win.isDestroyed()) win.webContents.executeJavaScript('window.__autoStart && window.__autoStart()', true).catch(() => {});
}

function createWindow() {
  const b = loadBounds();
  win = new BrowserWindow({
    ...b, minWidth: 320, minHeight: 200, backgroundColor: '#000000', title: 'Far Out', icon: path.join(__dirname, 'icon.png'),
    webPreferences: { backgroundThrottling: false, preload: path.join(__dirname, 'preload.js') },
  });
  if (b.maximized) win.maximize();
  win.on('close', saveBounds);
  win.webContents.on('did-finish-load', capture);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('before-input-event', (e, input) => {       // the menu is gone, so keep the one shortcut tinkerers want
    if (input.type === 'keyDown' && input.control && input.shift && input.key.toLowerCase() === 'i') win.webContents.toggleDevTools();
  });
  win.loadFile(path.join(__dirname, '..', 'index.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    const ses = session.defaultSession;

    ses.setDisplayMediaRequestHandler((request, callback) => {
      // we only want the sound, but a picture source is compulsory; no thumbnails, they're slow and unused
      desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
        .then((sources) => callback(sources.length ? { video: sources[0], audio: 'loopback' } : {}))   // 'loopback' = everything the PC is playing
        .catch(() => callback({}));
    }, { useSystemPicker: false });

    const allowed = new Set(['media', 'display-capture', 'fullscreen', 'screen-wake-lock', 'speaker-selection']);
    ses.setPermissionRequestHandler((wc, permission, callback) => callback(allowed.has(permission)));

    // pictures and clips go straight to Pictures\Far Out, without a dialog over the visuals
    ses.on('will-download', (e, item) => {
      try {
        const dir = path.join(app.getPath('pictures'), 'Far Out');
        fs.mkdirSync(dir, { recursive: true });
        item.setSavePath(path.join(dir, path.basename(item.getFilename())));
      } catch (err) { /* fall back to the normal save dialog */ }
    });

    ipcMain.on('capture', capture);
    ipcMain.on('on-top', (e, on) => { if (win) win.setAlwaysOnTop(!!on, 'floating'); });

    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
