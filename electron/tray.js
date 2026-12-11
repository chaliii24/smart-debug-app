/**
 * Windows system tray for the SmartDebug background agent.
 * The menu is rebuilt after each action so check marks always match the stored settings.
 */
import { Menu, Tray, nativeImage } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ICON_PATH = path.join(__dirname, 'assets', 'tray.png');

export function createTray({ actions }) {
  const image = nativeImage.createFromPath(ICON_PATH);
  const tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image);
  tray.setToolTip('SmartDebug - background agent');
  tray.on('click', actions.open);
  tray.on('double-click', actions.open);
  return tray;
}

export function updateTray(tray, { status, actions }) {
  if (!tray || tray.isDestroyed?.()) return;

  const monitoringLabel = status.running
    ? `Monitoring ${status.projectName ?? 'project'}`
    : 'Monitoring is paused';

  const menu = Menu.buildFromTemplate([
    {
      label: monitoringLabel,
      enabled: false,
    },
    { type: 'separator' },
    { label: 'Open SmartDebug', accelerator: 'Ctrl+Shift+D', click: actions.open },
    { label: 'Show latest diagnostic report', accelerator: 'Ctrl+Shift+E', click: actions.latest },
    { label: 'Scan now', click: actions.scan },
    { type: 'separator' },
    {
      label: 'Monitor files in the background',
      type: 'checkbox',
      checked: Boolean(status.running),
      click: actions.toggleMonitoring,
    },
    {
      label: 'Show error notifications',
      type: 'checkbox',
      checked: Boolean(status.notifications),
      click: actions.toggleNotifications,
    },
    {
      label: 'Start SmartDebug when Windows starts',
      type: 'checkbox',
      checked: Boolean(status.startAtLogin),
      click: actions.toggleStartAtLogin,
    },
    { label: 'Open reports folder', click: actions.openReports },
    { label: 'Settings', click: actions.settings },
    { type: 'separator' },
    { label: 'Exit SmartDebug', click: actions.exit },
  ]);

  tray.setContextMenu(menu);
  tray.setToolTip(
    status.running
      ? `SmartDebug - monitoring ${status.projectName ?? 'a project'}`
      : 'SmartDebug - background agent (idle)'
  );
}
