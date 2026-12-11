# SmartDebug background mode (Windows)

SmartDebug runs as a background desktop agent. The React dashboard is only a view: the
monitoring and diagnostic engines live in the Electron main process, so they keep working
when no window exists and when the dashboard is hidden.

## What happens at startup

1. Electron acquires a single-instance lock. If SmartDebug is already running, the new process
   exits and the existing window is shown.
2. No `BrowserWindow` is created. The tray icon appears and the background agent starts.
3. The agent reads `%APPDATA%\SmartDebug\smartdebug-state.json`.
4. If **auto monitor** is on and a project is configured, the agent scans that project, saves a
   report when it finds problems and starts the Chokidar watcher.
5. The agent applies the **Start with Windows** setting with
   `app.setLoginItemSettings({ openAtLogin, args: ['--hidden'] })`.
6. Global shortcuts are registered: **Ctrl+Shift+D** opens the dashboard, **Ctrl+Shift+E** opens
   the latest diagnostic report.

## Opening, hiding and exiting

| Action | Result |
| --- | --- |
| Tray icon click or double-click | Opens the dashboard |
| **Ctrl+Shift+D** | Opens the dashboard |
| Launch SmartDebug a second time | Opens the dashboard (no second agent starts) |
| **Esc** inside the dashboard | Hides the window |
| Window close button | Hides the window; the watcher stays active |
| Tray > Open SmartDebug | Opens the dashboard |
| Tray > Show latest diagnostic report | Opens the dashboard on the Reports page |
| Tray > Scan now | Scans the monitored project and saves a report |
| Tray > Monitor files in the background | Starts or stops the watcher |
| Tray > Show error notifications | Turns Windows notifications on or off |
| Tray > Start SmartDebug when Windows starts | Toggles the login item |
| Tray > Open reports folder | Opens the local report directory |
| Tray > Settings | Opens the dashboard on the Settings page |
| Tray > **Exit SmartDebug** | Stops the agent and quits |

`Ctrl+Shift+D` and `Ctrl+Shift+E` are true global shortcuts. Escape is handled by the
SmartDebug window, not registered globally, so it never blocks Escape in other applications.

Exiting does all of the following:

- closes the Chokidar watcher and clears its pending timers,
- unregisters both global shortcuts,
- removes the tray icon,
- terminates any running verification child process,
- destroys the window and exits the process.

## Report storage

Reports are written as JSON to:

```
%APPDATA%\SmartDebug\reports\<timestamp>-<reportId>.json
```

A report is written when:

- the agent scans a project at startup and finds problems,
- the agent scans on request from the tray or Settings,
- a watched file produces an **error**-severity finding (at most one report per project every
  2 seconds, to avoid write storms).

The newest 100 reports are kept; older reports are deleted automatically.

Report shape:

```json
{
  "id": "uuid",
  "createdAt": "2026-12-09T10:00:00.000Z",
  "scannedAt": "2026-12-09T10:00:00.000Z",
  "trigger": "startup | file-change | manual",
  "project": { "id": "...", "name": "...", "path": "..." },
  "summary": { "total": 4, "error": 1, "warning": 2, "info": 1, "fixable": 2, "files": 3 },
  "files": ["src/App.jsx"],
  "diagnostics": [
    {
      "id": "...",
      "relativeFile": "src/App.jsx",
      "severity": "error",
      "ruleId": "parse-error",
      "errorType": "Syntax",
      "description": "...",
      "line": 3,
      "column": 1,
      "fixAvailable": false
    }
  ]
}
```

Diagnostics in a report are summaries. Open the dashboard and re-scan to read a full diff or
apply a fix.

## Settings

Stored in `%APPDATA%\SmartDebug\smartdebug-state.json` under `settings`:

| Key | Default | Meaning |
| --- | --- | --- |
| `notifications` | `true` | Show a Windows notification for error-severity findings |
| `autoMonitor` | `true` | Start monitoring the remembered project when SmartDebug starts |
| `startAtLogin` | `false` | Register SmartDebug as a Windows login item |
| `monitoredProjectId` | `""` | Last project that was monitored |

Change them in **Settings > Background mode**, in the tray menu, or by starting/stopping the
watcher in the dashboard.

## Notifications

When an error-severity finding appears in a watched file:

1. The report is saved first. The dashboard is **not** opened automatically.
2. If notifications are enabled, a Windows notification shows the first error.
3. Clicking the notification opens the dashboard on the latest report.

Notifications need a visible tray session; they are skipped when the dashboard is already open
and focused.

## Separation from other applications

SmartDebug is a standalone Electron app. It does not inject scripts, overlays or panels into
any other application, including the Student Management System. It only reads and writes the
project folders you add, its own state directory and its own report directory.

## Testing

```bash
npm run test:background   # 25 assertions, real agent, no BrowserWindow
npm run test:analyzer     # 101 assertions, analyzers, fixer, store
npm run test:ui           # 44 assertions, real Electron dashboard
```

The background test covers:

- agent starts and monitors the configured project with no window,
- startup report is saved and counts errors,
- a changed file is re-analysed while no window exists,
- a serious error writes a report without opening a window,
- notification settings persist and are reported by the agent status,
- manual scans save reports and `latest` returns the newest one,
- stopping, restarting and shutting down close the watcher correctly.

To check the hidden start manually:

```bash
npm start
```

No window should appear. Check the tray icon, press **Ctrl+Shift+D**, then close the window and
confirm the tray icon is still active and a changed file still updates the Issues page.
