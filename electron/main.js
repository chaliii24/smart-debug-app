/**
 * SmartDebug desktop entry point.
 *
 * SmartDebug starts as a background agent: no window is created at startup, the tray icon
 * is the only visible surface and the analysis engine runs on its own. The dashboard window
 * is created the first time the user asks for it (tray, Ctrl+Shift+D or a second launch) and
 * closing it only hides it.
 */
import { app, BrowserWindow, Menu, globalShortcut, ipcMain, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.js';
import { createBackend } from './ipc.js';
import { BackgroundAgent } from './background.js';
import { createTray, updateTray } from './tray.js';
import { killRunningProcesses } from './fixer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.disableHardwareAcceleration();
app.setAppUserModelId('com.mydevprojects.smartdebug');

let mainWindow = null;
let backend = null;
let store = null;
let agent = null;
let tray = null;
let quitting = false;
let rendererReady = false;
let pendingIntent = null;

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  start();
}

function start() {
  app.on('second-instance', () => {
    // A second launch never starts a second agent; it only reveals the existing window.
    openWindow();
  });

  app.on('activate', () => openWindow());

  app.on('window-all-closed', () => {
    // The background agent stays alive when the dashboard closes.
  });

  app.on('before-quit', (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    void cleanup().finally(() => app.exit(0));
  });

  app.whenReady().then(init).catch((error) => {
    console.error('SmartDebug failed to start:', error);
    app.exit(1);
  });
}

async function init() {
  Menu.setApplicationMenu(null);

  const userData = app.getPath('userData');
  const reportsRoot = path.join(userData, 'reports');

  store = new Store(path.join(userData, 'smartdebug-state.json'));

  backend = createBackend({
    store,
    backupRoot: path.join(userData, 'backups'),
    baselineRoot: path.join(userData, 'baselines'),
    importsRoot: path.join(userData, 'imports'),
    getWindow: () => mainWindow,
    onSeriousDiagnostics: (payload) => agent?.handleSeriousDiagnostics(payload),
    onMonitoringChange: (payload) => agent?.handleMonitoringChange(payload),
    onSettingsChanged: (settings) => {
      agent?.applyStartAtLogin(settings.startAtLogin);
      refreshTray();
      sendToRenderer('background:changed', { status: agent?.getStatus() ?? null });
    },
  });
  backend.register(ipcMain);

  agent = new BackgroundAgent({
    store,
    backend,
    reportsRoot,
    getWindow: () => mainWindow,
    onStatusChange: (payload) => {
      if (payload?.report) sendToRenderer('reports:new', { report: payload.report });
      if (payload?.status) sendToRenderer('background:changed', { status: payload.status });
      if (payload?.openLatestReport) void openLatestReport();
      refreshTray();
    },
  });

  registerDesktopIpc(reportsRoot);
  registerGlobalShortcuts();
  setupTray();

  try {
    await agent.start();
  } catch (error) {
    // A failed first scan must not stop the tray or the global shortcuts.
    console.error('The background agent could not start monitoring:', error);
  }
  refreshTray();

  // A very early second launch is held until the IPC handlers exist.
  if (pendingIntent) {
    const intent = pendingIntent;
    pendingIntent = null;
    openWindow(intent);
  }
}

function registerDesktopIpc(reportsRoot) {
  const handle = (channel, fn) => {
    ipcMain.handle(channel, async (event, payload) => {
      try {
        return { ok: true, data: await fn(payload ?? {}, event) };
      } catch (error) {
        return {
          ok: false,
          error: { code: 'ERROR', message: error instanceof Error ? error.message : String(error) },
        };
      }
    });
  };

  handle('app:hide', () => {
    hideWindow();
    return { hidden: true };
  });

  handle('app:consumeIntent', () => {
    rendererReady = true;
    const intent = pendingIntent;
    pendingIntent = null;
    return { intent };
  });

  handle('background:status', () => ({ status: agent.getStatus() }));

  handle('background:scan', (payload) => agent.scanNow(payload.projectId));

  handle('background:monitor', (payload) => agent.monitorProject(payload.projectId));

  handle('background:stop', () => agent.stopMonitoring());

  handle('reports:list', async (payload) => ({ reports: await agent.reports.list(payload.limit ?? 50) }));

  handle('reports:latest', async () => ({ report: await agent.reports.latest() }));

  handle('reports:get', async (payload) => ({ report: await agent.reports.get(payload.id) }));

  handle('reports:openFolder', async () => {
    const error = await shell.openPath(reportsRoot);
    if (error) throw new Error(error);
    return { opened: true };
  });
}

function registerGlobalShortcuts() {
  try {
    globalShortcut.register('CommandOrControl+Shift+D', () => openWindow());
    globalShortcut.register('CommandOrControl+Shift+E', () => {
      void openLatestReport();
    });
  } catch (error) {
    console.error('Could not register the global shortcuts:', error);
  }
}

function setupTray() {
  try {
    tray = createTray({ actions: trayActions() });
    refreshTray();
  } catch (error) {
    console.error('Could not create the SmartDebug tray icon:', error);
  }
}

function trayActions() {
  return {
    open: () => openWindow(),
    latest: () => void openLatestReport(),
    scan: async () => {
      await agent?.scanNow();
      refreshTray();
    },
    toggleMonitoring: async () => {
      await agent?.toggleMonitoring();
      refreshTray();
    },
    toggleNotifications: () => {
      const current = store.getSettings().notifications !== false;
      store.updateSettings({ notifications: !current });
      refreshTray();
      sendToRenderer('background:changed', { status: agent?.getStatus() });
    },
    toggleStartAtLogin: () => {
      const current = store.getSettings().startAtLogin === true;
      store.updateSettings({ startAtLogin: !current });
      agent?.applyStartAtLogin(!current);
      refreshTray();
      sendToRenderer('background:changed', { status: agent?.getStatus() });
    },
    openReports: () => {
      void shell.openPath(agent.reports.directory);
    },
    settings: () => openWindow({ page: 'settings' }),
    exit: () => app.quit(),
  };
}

function refreshTray() {
  if (!tray || !agent) return;
  try {
    updateTray(tray, { status: agent.getStatus(), actions: trayActions() });
  } catch {
    /* A tray that cannot refresh must not stop monitoring. */
  }
}

function sendToRenderer(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed() || !rendererReady) return;
  mainWindow.webContents.send(channel, payload);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1180,
    minHeight: 720,
    backgroundColor: '#0b0e14',
    show: false,
    autoHideMenuBar: true,
    title: 'SmartDebug',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (!quitting) mainWindow?.show();
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devServer = process.env.VITE_DEV_SERVER_URL;
    if (devServer && url.startsWith(devServer)) return;
    if (url.startsWith('file://')) return;
    event.preventDefault();
  });

  // Escape hides the dashboard. This is window-scoped (not a global grab) so Escape keeps
  // working in every other Windows application.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') {
      hideWindow();
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('did-start-loading', () => {
    rendererReady = false;
  });

  // Closing the dashboard hides it. Only the tray "Exit SmartDebug" item terminates the agent.
  mainWindow.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    hideWindow();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    rendererReady = false;
  });

  const devServer = process.env.VITE_DEV_SERVER_URL;
  if (devServer) {
    mainWindow.loadURL(devServer);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

function openWindow(intent = null) {
  if (quitting) return;
  pendingIntent = intent ? { ...intent } : pendingIntent;
  if (!backend) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
  } else {
    mainWindow.show();
    mainWindow.focus();
    if (pendingIntent && rendererReady) {
      mainWindow.webContents.send('app:navigate', pendingIntent);
      pendingIntent = null;
    }
  }
}

function hideWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.hide();
}

async function openLatestReport() {
  try {
    const report = await agent?.reports.latest();
    openWindow({ page: 'reports', reportId: report?.id ?? null });
  } catch {
    openWindow({ page: 'reports' });
  }
}

async function cleanup() {
  try {
    globalShortcut.unregisterAll();
  } catch {
    /* ignore */
  }
  try {
    if (tray && !tray.isDestroyed()) tray.destroy();
  } catch {
    /* ignore */
  }
  try {
    killRunningProcesses();
  } catch {
    /* ignore */
  }
  try {
    await agent?.shutdown();
  } catch {
    /* ignore */
  }
  try {
    await backend?.shutdown();
  } catch {
    /* ignore */
  }
  try {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
  } catch {
    /* ignore */
  }
}
