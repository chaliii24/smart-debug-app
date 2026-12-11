/**
 * Background agent test.
 *
 * Runs Electron without any BrowserWindow: the agent must scan, watch files, write reports
 * and honour its settings with no dashboard mounted. Also checks that the agent never
 * creates a window when it finds a serious error.
 *
 * Run with: npm run test:background
 */
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../electron/store.js';
import { createBackend } from '../electron/ipc.js';
import { BackgroundAgent } from '../electron/background.js';

app.disableHardwareAcceleration();
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

const tempRoot = path.join(os.tmpdir(), `smartdebug-background-${Date.now()}`);
const userData = path.join(tempRoot, 'userData');
const fixture = path.join(tempRoot, 'fixture-project');
const reportsRoot = path.join(userData, 'reports');

let passed = 0;
let failed = 0;
const failures = [];

function check(label, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function writeFixture() {
  fs.mkdirSync(path.join(fixture, 'src'), { recursive: true });
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(
    path.join(fixture, 'package.json'),
    JSON.stringify({ name: 'background-fixture', version: '1.0.0' }, null, 2)
  );
  fs.writeFileSync(
    path.join(fixture, 'src', 'App.jsx'),
    `export default function App() {\n  var label = 'Hello';\n  debugger;\n  return <h1>{label}</h1>;\n}\n`
  );
  fs.writeFileSync(
    path.join(fixture, 'src', 'utils.js'),
    `export function add(a, b) {\n  return a + b;\n}\n`
  );
  // A syntax error is a hard (error-severity) diagnostic, so the agent must report it.
  fs.writeFileSync(path.join(fixture, 'src', 'broken.js'), 'export const value = ;\n');
}

async function waitFor(fn, { timeout = 15000, interval = 200 } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = await fn();
    if (value) return value;
    await sleep(interval);
  }
  return null;
}

async function main() {
  writeFixture();
  app.setPath('userData', userData);
  await app.whenReady();

  const store = new Store(path.join(userData, 'smartdebug-state.json'));
  const { project } = store.addProject({ name: 'background-fixture', projectPath: fixture });

  let agent = null;
  const backend = createBackend({
    store,
    backupRoot: path.join(userData, 'backups'),
    getWindow: () => null,
    onSeriousDiagnostics: (payload) => agent?.handleSeriousDiagnostics(payload),
    onMonitoringChange: (payload) => agent?.handleMonitoringChange(payload),
  });

  agent = new BackgroundAgent({
    store,
    backend,
    reportsRoot,
    getWindow: () => null,
    notify: false,
  });

  try {
    console.log('\nStartup without a renderer');
    await agent.start();

    const status = agent.getStatus();
    check('agent reports running', status.running === true);
    check('monitored project restored', status.projectId === project.id, String(status.projectId));
    check('no dashboard window created', BrowserWindow.getAllWindows().length === 0);
    check('watcher owns the project', backend.watcher.running === true);
    check('monitored project persisted', store.getSettings().monitoredProjectId === project.id);

    console.log('\nStartup diagnostic report');
    const reports = await agent.reports.list();
    check('startup report saved', reports.length > 0, String(reports.length));
    check('report trigger is startup', reports[0]?.trigger === 'startup', reports[0]?.trigger);
    check('report counts errors', (reports[0]?.summary?.error ?? 0) > 0);
    check(
      'report file is inside the reports folder',
      fs.readdirSync(reportsRoot).some((name) => name.endsWith('.json'))
    );

    console.log('\nMonitoring while the dashboard is hidden');
    check('notifications enabled by default', agent.getStatus().notifications === true);

    await sleep(2200);
    fs.writeFileSync(
      path.join(fixture, 'src', 'utils.js'),
      'export function add(a, b) {\n  return a +;\n}\n'
    );

    const updated = await waitFor(() => {
      const analysis = backend.listAnalysis(project.id);
      return analysis?.diagnostics?.some(
        (diagnostic) => diagnostic.relativeFile === 'src/utils.js' && diagnostic.severity === 'error'
      );
    });
    check('changed file analysed without a window', Boolean(updated));

    const secondReport = await waitFor(async () => {
      const list = await agent.reports.list();
      return list.find((entry) => entry.trigger === 'file-change') ?? null;
    });
    check('serious error wrote a report', Boolean(secondReport));
    check('report saved without opening a window', BrowserWindow.getAllWindows().length === 0);

    console.log('\nSettings');
    store.updateSettings({ notifications: false });
    check('notification setting respected', agent.getStatus().notifications === false);
    check('notification setting persisted', store.getSettings().notifications === false);

    store.updateSettings({ notifications: true, startAtLogin: false, autoMonitor: true });
    const reloaded = new Store(path.join(userData, 'smartdebug-state.json'));
    check('settings survive a reload', reloaded.getSettings().notifications === true);

    console.log('\nManual scan and report ordering');
    const scan = await agent.scanNow(project.id);
    check('manual scan succeeds', scan.ok === true);
    check('manual scan saves a report', Boolean(scan.report?.id));
    const latest = await agent.reports.latest();
    check('latest report is the manual scan', latest?.id === scan.report?.id, latest?.id);
    check('latest report keeps summary counts', (latest?.summary?.total ?? 0) > 0);

    console.log('\nLifecycle');
    await agent.stopMonitoring();
    check('monitoring stops on request', backend.watcher.running === false);
    check('watcher state cleared', store.getSettings().monitoredProjectId === '');

    const restart = await agent.start();
    check('agent start is idempotent', restart.running === false);

    await agent.ensureMonitoring(store.getProject(project.id), { trigger: 'manual', silent: true });
    check('monitoring can restart for the same project', backend.watcher.running === true);

    await agent.shutdown();
    check('shutdown closes the watcher', backend.watcher.running === false);
  } finally {
    console.log(`\n${passed} passed, ${failed} failed`);
    if (failures.length) console.log('Failures:', failures.join(' | '));
    await backend.shutdown().catch(() => {});
    await sleep(600);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        fs.rmSync(tempRoot, { recursive: true, force: true });
        break;
      } catch {
        await sleep(400);
      }
    }
    initExit();
  }
}

function initExit() {
  app.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error('BACKGROUND TEST FAILED:', error);
  failed += 1;
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  initExit();
});
