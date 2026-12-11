# SmartDebug

A private, offline debugging assistant for Windows. Point it at any local JavaScript,
TypeScript, React, HTML or CSS project and it will scan the workspace, explain what is
wrong, show the exact corrected code, and apply a fix only after you approve it.

Everything runs on this machine. SmartDebug has no accounts, no telemetry, no cloud API and
no source-code upload. The only optional network call is to a local Ollama instance on
`127.0.0.1:11434`.

![Overview](docs/overview.png)

## Features

- **Project import** — add a local folder or import a ZIP archive. The archive is unpacked
  locally; `node_modules`, `.git`, build output, caches and temporary files are skipped. No
  source code leaves the machine.
- **Initial baseline analysis** — immediately after import, SmartDebug records the directory
  structure, languages, functions, classes, components, imports, dependencies, package
  configuration, database schemas and queries, existing findings, tests and configuration.
- **Immutable baseline and version history** — the original files and their SHA-256 hashes
  are stored once. New baselines are appended; the first one is never overwritten. You can
  view, compare and restore any version.
- **Project knowledge map** — a local description of every file, its functions and components,
  the links between files, the entry points, the database tables and the important business
  logic. Optional local-AI descriptions deepen it on request.
- **Two separate references** — the original, immutable baseline answers *did this error
exist in the uploaded project?* The latest known version (`working.json`) answers *is this
error new since the last check?* A later approved baseline never replaces the origin
reference.
- **Change intelligence** — each save is compared with the previous state and with the
  original baseline. Added, modified and deleted files, affected functions and possible
  regressions are reported. A difference is not treated as an error: only findings that were
  absent in the baseline are marked **introduced**.
- **Workspace monitoring** — add any folder; scan it on demand or start the Chokidar watcher
  to re-analyse files as they change.
- **Background agent and system tray** — SmartDebug starts without a window and keeps the
  watcher and the analyzers running while the dashboard is hidden. See
  [Background mode](#background-mode-windows).
- **Static analysis** with a self-contained ESLint 9 flat config (JavaScript, TypeScript,
  React, hooks) plus a dependency-free rule engine for issues ESLint does not cover.
- **HTML analysis** with parse5: missing doctype, image alt text, duplicate IDs,
  `javascript:` URLs, remote scripts and inline event handlers.
- **CSS analysis** with PostCSS: unknown properties, `0px` values, duplicate declarations,
  invalid hex colours and empty rules.
- **Exact corrections** — every fixable finding carries the original file, a line-range edit,
  the corrected full file, a before/after diff and a confidence level.
- **Runtime error capture** — paste a browser console or terminal stack trace; frames inside
  the project are mapped back to the exact file, line and column.
- **Optional local AI review** through Ollama and a Qwen Coder model. The rule engine and
  ESLint remain the primary analyzers and work with Ollama switched off.
- **Approval-first writes** — Copy, Apply, Reject, Revert and Run Verification. A timestamped
  backup is created before every write, and a content hash prevents stale suggestions from
  overwriting newer work.
- **Health dashboard** — health score, severity mix, files needing attention and recent
  findings.
- **Local-only, hardened Electron shell** — sandboxed renderer, context isolation, narrow
  preload bridge, production CSP and no remote navigation.

![Issues and diff](docs/issues.png)

## Technology

| Layer | Technology |
| --- | --- |
| UI | React 19, JavaScript (JSX), plain CSS |
| Build | Vite 8 |
| Desktop | Electron 45 |
| Runtime | Node.js 22 |
| JavaScript / TypeScript linting | ESLint 9 (flat config), `typescript-eslint`, `eslint-plugin-react`, `eslint-plugin-react-hooks` |
| HTML parsing | parse5 |
| CSS parsing | PostCSS |
| Code structure parsing | TypeScript compiler API (ships with the project) |
| File watching | Chokidar 4 |
| Local AI (optional) | Ollama + Qwen Coder over `127.0.0.1:11434` |
| Packaging | electron-builder (NSIS installer) |

Chokidar is pinned to `^4.0.3` because Chokidar 6 requires Node 22.22 or newer.

## Getting started

Requirements: **Windows 10/11**, **Node.js 20+** (Node 22 recommended) and npm.

```bash
cd SmartDebug
npm install
npm run dev        # Vite dev server + Electron with hot reload
```

For a production-style run:

```bash
npm start          # builds the renderer, then launches Electron
```

SmartDebug starts hidden in the Windows tray. Click the tray icon, press **Ctrl+Shift+D** or
launch the app again to open the dashboard. Use **Exit SmartDebug** in the tray menu to stop
the background agent.

Build the Windows installer:

```bash
npm run dist       # release/SmartDebug-Setup-1.0.0.exe
```

The unpacked application is also available at `release/win-unpacked/SmartDebug.exe`.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Development mode with Vite HMR and Electron |
| `npm run build` | Build the React renderer into `dist/` |
| `npm start` | Build and run the desktop app |
| `npm run dist` | Build the NSIS installer into `release/` |
| `npm run test:analyzer` | Analyzer, fixer, runtime parser and store tests (101 assertions) |
| `npm run test:baseline` | ZIP import, knowledge map, baseline, change and restore tests (57 assertions) |
| `npm run test:background` | Background agent test with no window (25 assertions) |
| `npm run test:ui` | Real-Electron UI test with screenshots (44 assertions) |
| `npm run test:packaged` | Packaged-build smoke test (10 assertions; run after `npm run dist`) |

## Using SmartDebug

1. **Add a project** with the **+** button in the sidebar. Choose the project folder, or press
   **Import ZIP** to unpack an archive locally. The original code is analysed and saved as the
   first baseline before monitoring starts.
2. Press **Scan project** or open **Baseline** to inspect the knowledge map and changes. The
   first scan analyses up to 1,500 supported files.
3. Open **Issues**, search or filter by severity, source, language or fixability.
4. Select a finding to read the explanation, compare the diff and inspect the corrected code.
5. Press **Apply fix** (confirmation required) or **Reject**. Every applied fix can be reverted
   from its backup.
6. Optionally press **Run verification** to execute the project's configured command after a
   fix, then review the exit code and output.
7. Use **Runtime** to paste a stack trace, and **AI review** for optional local-model
   suggestions on one file at a time.

![Fix applied](docs/fix-applied.png)

### Verification commands

Set a verification command per project in **Settings** (for example `npm test`, `npm run
typecheck` or `npm run lint`). SmartDebug never starts your dev server automatically and never
runs the command unless you press **Run verification**. The command runs in the project folder
with a 180-second timeout.

### Local AI setup

1. Install [Ollama](https://ollama.com/) once.
2. Pull a coding model: `ollama pull qwen2.5-coder`.
3. Keep Ollama running: `ollama serve`.

SmartDebug sends one file per request to `127.0.0.1:11434` and includes the static findings
for that file as context. It never sends the whole project, never contacts another host and
degrades gracefully when Ollama is unavailable.

![Local AI review](docs/ai.png)

## What SmartDebug checks

| Language | Analyzer | Examples |
| --- | --- | --- |
| JavaScript / TypeScript | ESLint 9 flat config | `no-var`, `eqeqeq`, `no-debugger`, unused variables, React hooks rules |
| JavaScript / TypeScript | Built-in rule engine | async `forEach`, hardcoded credentials, empty `catch`, `dangerouslySetInnerHTML`, `target="_blank"` without `noopener` |
| React (JSX/TSX) | ESLint + rule engine | missing `alt` text, unsafe HTML injection, target-blank links |
| HTML | parse5 | missing doctype, duplicate IDs, image alt text, `javascript:` URLs, remote scripts, inline handlers |
| CSS | PostCSS | unknown properties, `0px`, duplicate declarations, invalid hex colours, empty rules |
| Runtime | Stack-trace parser | console/terminal errors mapped to project files |

Comments and string literals are masked before pattern rules run, so `// debugger;` does not
produce a finding. Files larger than 1 MB, binary files and common build/dependency folders
(`node_modules`, `dist`, `build`, `.git`, `.next`, `coverage`, …) are skipped.

## Project import and baseline

The **Baseline** page shows the original project, the knowledge map, the current differences
and the version history.

| Task | Where |
| --- | --- |
| Import a ZIP or a folder | **+** in the sidebar; choose a folder or **Import ZIP** |
| View the original baseline | Baseline > **Baseline**, or Version history > **View** |
| Compare baseline with current code | Baseline > **Changes** > **Compare now** |
| Inspect files, functions and dependencies | Baseline > **Knowledge map** |
| Add local-AI file descriptions | Baseline > Knowledge map > **Describe with local AI** |
| Restore a previous snapshot | Baseline > Version history > **Restore** (confirmation required) |
| Establish a new baseline | Baseline > Changes > **New baseline** (approval required) |

Safety rules:

- The original baseline is immutable. A new baseline is a new version; old ones stay.
- Restoring a version first backs up the current files under `backups/restore/`, then writes
  the snapshot. Files that are not in the snapshot are kept.
- A changed file is not an error. Diagnostics are compared with the baseline and marked
  `Pre-existing` or `Introduced`. Findings that disappeared are listed as fixed.
- Generated patches are still rejected when the file changed after the patch was created, and
  every applied fix still requires approval and a backup.

See [docs/baseline.md](docs/baseline.md) for the storage layout, change algorithm and tests.

## Background mode (Windows)

SmartDebug is a background desktop agent. At startup it creates no window: the tray icon is
the only visible surface and `BackgroundAgent` scans the monitored project, starts Chokidar
and writes diagnostic reports without a renderer.

| Action | How |
| --- | --- |
| Open the dashboard | Tray icon, second launch, **Ctrl+Shift+D** or tray > Open SmartDebug |
| Show the latest diagnostic report | **Ctrl+Shift+E** or tray > Show latest diagnostic report |
| Hide the dashboard | **Esc**, the window close button, or **SmartDebug > Hide** (close hides, it does not exit) |
| Scan now | Tray > Scan now, or **Settings > Background mode > Scan now** |
| Pause or resume monitoring | Tray > Monitor files in the background |
| Start with Windows | Tray > Start SmartDebug when Windows starts, or Settings > Background mode |
| Stop the agent | Tray > **Exit SmartDebug** |

Escape is handled by the SmartDebug window itself, so it only hides SmartDebug and never
interferes with other applications. The two Ctrl+Shift shortcuts are global.

Behaviour:

- The Chokidar watcher and the analysis engine live in the main process. No React component
  starts, stops or owns them.
- Closing the dashboard hides the window. Only **Exit SmartDebug** closes the watcher, removes
  the global shortcuts, stops verification child processes and quits.
- A second launch is refused by the single-instance lock and only reveals the existing window.
- Error-severity findings from a watched file save a JSON report under `reports/`. Windows
  notifications are optional (default on) and can be switched off in the tray or Settings.
- When a serious error is found, the report is saved without opening the window.
- Diagnostics and notifications always come from the local machine; nothing is uploaded.
- SmartDebug is a separate desktop app. It does not inject any interface into other
  applications such as the Student Management System.

See [docs/background-mode.md](docs/background-mode.md) for the full Windows guide, report
format and test instructions.

## Data storage, backups & privacy

State is stored in Electron's application data directory:

```
%APPDATA%\SmartDebug\smartdebug-state.json
%APPDATA%\SmartDebug\backups\<projectId>\<timestamp>\<relative path>
%APPDATA%\SmartDebug\reports\<timestamp>-<reportId>.json
%APPDATA%\SmartDebug\baselines\<projectId>\index.json
%APPDATA%\SmartDebug\baselines\<projectId>\versions\<versionId>\manifest.json
%APPDATA%\SmartDebug\baselines\<projectId>\versions\<versionId>\files\<relative path>
%APPDATA%\SmartDebug\baselines\<projectId>\versions\<versionId>\knowledge.json
%APPDATA%\SmartDebug\baselines\<projectId>\working.json
%APPDATA%\SmartDebug\baselines\<projectId>\ai-knowledge.json
%APPDATA%\SmartDebug\imports\<uuid>\
```

Analysis results are kept in memory for the session and rebuilt by scanning. Project
settings, monitoring preferences, backups and up to 100 diagnostic reports persist across
restarts. A backup is copied before each write and is validated to live
inside the SmartDebug backup root before it can be restored.

There is **no telemetry, analytics, crash reporting or cloud AI**. The renderer cannot read
files or run commands directly: every operation goes through an allow-listed IPC channel.

## Security model

- The renderer is sandboxed with `contextIsolation: true`, `nodeIntegration: false` and
  `webSecurity: true`.
- `electron/preload.cjs` exposes only the explicit `window.smartdebug` API; there is no
  `require`, `process` or filesystem access in React.
- Every operation is an allow-listed IPC channel handled in the main process.
- File writes require a user action, are confined to the monitored project, use an atomic
  temp-file rename and are guarded by the hash of the file that was scanned.
- Backups must be inside the SmartDebug backup root to be restored.
- The production bundle receives a strict CSP; new windows are denied and navigation outside
  the app bundle is blocked.
- DevTools are disabled in packaged builds.

## Architecture

```
SmartDebug/
├─ electron/
│  ├─ main.js               Electron lifecycle, single instance, window, tray, shortcuts
│  ├─ background.js         Background agent: monitoring, reports, notifications
│  ├─ reports.js            Local JSON report store (atomic writes, pruning)
│  ├─ zip.js                Dependency-free ZIP reader/writer for local import
│  ├─ knowledge.js          Project knowledge map (TypeScript parser, SQL, entry points)
│  ├─ baseline.js           Immutable baseline store and version index
│  ├─ baseline-service.js   Import analysis, change context, restore, AI enrichment
│  ├─ changes.js            File diff, added/removed lines, origin classification
│  ├─ tray.js               Windows tray icon and menu
│  ├─ assets/tray.png       Tray icon
│  ├─ preload.cjs           contextBridge API (the only renderer ↔ main surface)
│  ├─ ipc.js                IPC handlers, analysis cache, watcher integration
│  ├─ store.js              Persistent project/settings store
│  ├─ project-files.js      Safe walking, reading, hashing and atomic writes
│  ├─ fixer.js              Backup, apply, revert and verification runner
│  ├─ watcher.js            Chokidar watcher with debounced re-analysis
│  ├─ ai.js                 Optional Ollama client (loopback only)
│  └─ analyzer/
│     ├─ index.js           File/project orchestration and summary
│     ├─ diagnostic.js      Diagnostic shape, IDs, snippets, text edits
│     ├─ eslint-runner.js   Self-contained ESLint 9 flat config
│     ├─ rule-engine.js     Dependency-free fallback/heuristic rules
│     ├─ custom-rules.js    SmartDebug ESLint plugin rules
│     ├─ html-analyzer.js   parse5 HTML checks
│     ├─ css-analyzer.js    PostCSS CSS checks
│     └─ runtime.js         Stack-trace ingestion and path mapping
├─ shared/
│  └─ constants.js          Supported extensions, ignored folders, limits, labels
├─ src/
│  ├─ App.jsx               Application state and page routing
│  ├─ components/           Sidebar, topbar, overview, baseline, issues, runtime, AI, reports, settings
│  ├─ lib/                  IPC wrapper, formatting and diff helpers
│  └─ styles.css            Design system and responsive layout
├─ test/
│  ├─ analyzer.test.js      Analyzer/fixer/runtime/store suite
│  ├─ baseline.test.js      ZIP import, knowledge map, baseline, change and restore suite
│  ├─ background.test.js    Background agent test with no BrowserWindow
│  ├─ ui.test.js            End-to-end Electron UI test + screenshots
│  └─ packaged.test.mjs     Packaged-build smoke test over CDP
├─ docs/                    Screenshots used in this README
└─ dist/, release/          Build outputs
```

### IPC channels

| Channel | Purpose |
| --- | --- |
| `app:meta` | Version, runtime versions, backup root, supported extensions |
| `app:openBackups` | Open the backups folder in File Explorer |
| `projects:list` / `browse` / `add` / `remove` / `update` / `reveal` / `detect` | Project management and command detection |
| `projects:importZip` | Pick a ZIP, extract it locally and run the import analysis |
| `baseline:status` / `list` / `get` / `compare` / `create` / `restore` / `openFolder` | Baseline versions, changes, restore and approval |
| `knowledge:get` / `enrich` | Read the project knowledge map; add optional local-AI descriptions |
| `settings:get` / `update` | Global AI model and enable/disable flag |
| `analysis:scan` / `file` / `list` / `get` / `clear` | Project and single-file analysis with baseline origin |
| `fix:apply` / `reject` / `revert` | Approved writes, rejections and backup restore |
| `verify:run` | Run the project's verification command |
| `runtime:ingest` | Parse a pasted stack trace |
| `ai:status` / `analyze` | Ollama availability and one-file AI review |
| `watcher:start` / `stop` / `status` | Chokidar file monitoring |
| `background:status` / `scan` / `monitor` / `stop` | Background agent state and scans |
| `reports:list` / `latest` / `get` / `openFolder` | Local diagnostic reports |
| `app:hide` / `app:consumeIntent` | Hide the dashboard; collect a pending tray/shortcut request |
| `file:preview` | Read a file preview for the UI |
| `analysis:progress` / `complete` / `updated` / `error`, `watcher:event` | Main → renderer events |
| `app:navigate`, `reports:new`, `background:changed` | Tray/shortcut navigation and background state events |

## Testing

```bash
npm run test:analyzer
npm run test:ui
```

`test:analyzer` covers project walking and path confinement, the fallback rule engine, ESLint
integration, HTML and CSS analyzers, full project analysis, runtime stack-trace mapping,
apply/backup/revert, stale-hash rejection, verification pass/fail and store persistence —
**101/101 passing**.

`test:baseline` exercises the feature without Electron: ZIP extraction (including a
zip-slip entry and skipped `node_modules`, `.git` and `dist`), the knowledge map (functions,
components, resolved imports, external dependencies, SQL tables and queries, tests, entry
points), immutable baseline creation, working-state comparison, introduced/pre-existing
classification, original-code context, line diffs, guarded restore with a backup, new
baseline approval, the separate original and latest references and the absence of network
calls — **57/57 passing**.

`test:background` starts the real agent with no BrowserWindow against a temporary fixture. It
checks startup monitoring, the saved startup report, re-analysis of a changed file while no
window exists, a report saved for a serious error without opening a window, notification and
startup settings, report ordering, manual scans and clean shutdown — **25/25 passing**.

`test:ui` launches a real Electron window against a temporary fixture project and a temporary
`userData` directory. It verifies the sandbox bridge (`window.require`, `window.process` and
`window.module` are undefined), first-run state, scanning, filters, issue detail and diff,
apply with confirmation, backup creation, verification, revert, reject, runtime ingestion,
the offline AI page, settings, the file watcher and the Baseline page, then writes
screenshots to `test-output/` — **49/49 passing**, with no renderer console errors or warnings.

`test:packaged` launches the unpacked build from `release/win-unpacked/` with an isolated
`--user-data-dir`, adds a fixture project through the real preload API, scans it, applies a
fix and confirms the file changed and the backup exists inside the isolated profile —
**10/10 passing**. It requires `npm run dist` first.

## Known limitations

- SmartDebug is a static analyzer and a log ingester, not an attached debugger. Runtime
  findings come from stack traces you paste; it does not set breakpoints or inject probes.
- Supported languages are JavaScript, TypeScript, React (JSX/TSX), HTML and CSS. Other
  languages are ignored; the rule engine is structured so analyzers can be added.
- The ESLint configuration is intentionally self-contained and ignores the project's own
  ESLint config so results are consistent between workspaces.
- AI review requires Ollama and a local model. It is optional; without it, static analysis,
  rule-based fixes, runtime capture and verification still work.
- Small local models can produce incorrect suggestions. Every AI answer is a proposal and
  must be reviewed as a diff before it can be applied.
- Verification runs an arbitrary command configured by the user, with the user's permissions.
- The installer is unsigned and uses the default Electron icon (no signing certificate or
  custom icon asset was provided).
- Linux/macOS packaging is not configured; the target is Windows x64.
- Windows notifications require a packaged build with a Start Menu shortcut for the app name
  to show correctly; they still work in development but may show a generic Electron name.
- **Start with Windows** uses the Windows login item for the current executable. Test it in an
  installed build, not from `npm run dev`.
- Background reports keep summaries only (file, line, rule and description). Full diffs stay in
  the running session; re-scan to apply a fix.
- A baseline captures up to 2,000 text files (1 MB each). Larger projects are analysed up to
  that limit; the manifest records what was captured.
- The first import analysis reads and lints the project. A large project takes time and runs
  only once, before monitoring starts.
- The knowledge map uses the TypeScript parser for JavaScript, TypeScript, JSX and TSX. HTML,
  CSS, SQL, Prisma schemas and configuration files use smaller detectors, so descriptions are
  approximate for those files.
- AI file descriptions run only when you press **Describe with local AI**. They require Ollama
  and a local model; without them the knowledge map is still built by static analysis.
- Baseline restore writes only files that are in the snapshot. Files you added later are kept,
  because SmartDebug never deletes project files.
- The knowledge map describes the latest baseline. After restoring an older snapshot, create a
  new baseline if you want the map to describe the restored code.
- A restored snapshot is not a new baseline. Compare always uses the latest baseline until you
  approve a new one.
- Global shortcuts can be taken by another application. If Ctrl+Shift+D does not respond, use
  the tray icon.

## License

MIT
