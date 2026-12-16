// Игротека для Windows: окно с сайтом Игротеки.
// Сайт открывается по своему адресу, поэтому все обновления с GitHub приходят сами,
// а без интернета приложение работает из сохранённой копии.

const { app, BrowserWindow, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const SITE = require('./site.json').url; // https://<владелец>.github.io/<репозиторий>/
const SCHEME = 'com.igroteka.app'; // ссылки из писем: com.igroteka.app://auth?code=…

let win = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const link = linkFrom(argv);
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
      if (link) win.loadURL(pageFor(link));
    }
  });

  app.setAsDefaultProtocolClient(SCHEME);
  // Сайт узнаёт, что он открыт в приложении для Windows
  app.userAgentFallback = `${app.userAgentFallback} IgrotekaDesktop/${app.getVersion()}`;

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    createWindow(pageFor(linkFrom(process.argv)));
  });
  app.on('window-all-closed', () => app.quit());
}

function linkFrom(argv) {
  return (argv || []).find((a) => typeof a === 'string' && a.startsWith(`${SCHEME}://`)) || null;
}

// com.igroteka.app://auth?code=…&reset=1 → https://…/igroteka/?code=…&reset=1
function pageFor(link) {
  if (!link) return SITE;
  try {
    return SITE + new URL(link).search;
  } catch {
    return SITE;
  }
}

const isSite = (url) => url.startsWith(SITE) || url === SITE.replace(/\/$/, '');

// Размер и положение окна запоминаются между запусками
const stateFile = () => path.join(app.getPath('userData'), 'window.json');
function readState() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return {}; }
}
function saveState() {
  if (!win || win.isDestroyed()) return;
  const st = { ...win.getNormalBounds(), maximized: win.isMaximized() };
  try { fs.writeFileSync(stateFile(), JSON.stringify(st)); } catch { /* не страшно */ }
}

function createWindow(url) {
  const st = readState();
  win = new BrowserWindow({
    width: st.width || 1280,
    height: st.height || 860,
    x: st.x,
    y: st.y,
    minWidth: 380,
    minHeight: 560,
    show: false,
    title: 'gameTrack',
    backgroundColor: '#101218',
    icon: path.join(__dirname, 'icon.png'),
    // Трейлеры в подборке играют сразу со звуком, если звук включён
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  if (st.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', saveState);
  win.on('page-title-updated', (e) => e.preventDefault());

  // Чужие ссылки (RAWG, GitHub, загрузка APK) открываются в обычном браузере
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/i.test(target)) shell.openExternal(target);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, target) => {
    if (isSite(target) || target.startsWith('file:')) return;
    e.preventDefault();
    if (/^https?:/i.test(target)) shell.openExternal(target);
  });

  // Нет интернета при самом первом запуске — показываем понятный экран
  win.webContents.on('did-fail-load', (_e, code, _desc, failedUrl, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3 — загрузку прервал переход, это не ошибка
    win.loadFile(path.join(__dirname, 'offline.html'), { query: { to: isSite(failedUrl || '') ? failedUrl : SITE } });
  });

  // F5 / Ctrl+R — обновить, Ctrl+Shift+I — инструменты разработчика, F11 — во весь экран
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const k = input.key.toLowerCase();
    if (k === 'f5' || (input.control && k === 'r')) { win.webContents.reload(); e.preventDefault(); }
    else if (input.control && input.shift && k === 'i') { win.webContents.toggleDevTools(); e.preventDefault(); }
    else if (k === 'f11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
  });

  win.loadURL(url);
}
