import { app, BrowserWindow, ipcMain } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Store } from '../electron/store.js';
import { createBackend } from '../electron/ipc.js';

app.disableHardwareAcceleration();
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

const projectRoot = path.resolve('.');
const tempRoot = path.join(os.tmpdir(), `smartdebug-ui-${Date.now()}`);
const userData = path.join(tempRoot, 'userData');
const fixture = path.join(tempRoot, 'demo-project');
const outputDir = path.join(projectRoot, 'test-output');

app.setPath('userData', userData);

let passed = 0;
let failed = 0;
const failures = [];
const consoleErrors = [];
const consoleWarnings = [];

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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function writeFixture() {
  fs.rmSync(tempRoot, { recursive: true, force: true });
  fs.mkdirSync(path.join(fixture, 'src'), { recursive: true });
  fs.mkdirSync(outputDir, { recursive: true });

  fs.writeFileSync(
    path.join(fixture, 'package.json'),
    JSON.stringify(
      {
        name: 'demo-project',
        version: '1.0.0',
        private: true,
        scripts: { test: 'node verify.js' },
      },
      null,
      2
    )
  );

  fs.writeFileSync(
    path.join(fixture, 'src', 'App.jsx'),
    `import { useState } from 'react';

export default function App() {
  const [count, setCount] = useState(0);
  var label = 'Count';
  if (count == 1) {
    console.log('one');
  }
  debugger;
  return (
    <div>
      <img src="logo.png" />
      <a href="/help" target="_blank">Help</a>
      <button onClick={() => setCount(count + 1)}>{label}</button>
    </div>
  );
}
`
  );

  fs.writeFileSync(
    path.join(fixture, 'src', 'utils.js'),
    `export function sum(values) {
  var total = 0;
  values.forEach(async (value) => {
    total += value;
  });
  return total;
}
`
  );

  fs.writeFileSync(
    path.join(fixture, 'src', 'clean.js'),
    `export function add(a, b) {
  return a + b;
}
`
  );

  fs.writeFileSync(
    path.join(fixture, 'index.html'),
    `<html>
  <head><title>Demo</title></head>
  <body>
    <img src="hero.png">
    <div id="panel"></div>
    <div id="panel"></div>
    <a href="javascript:alert(1)">Bad link</a>
  </body>
</html>
`
  );

  fs.writeFileSync(
    path.join(fixture, 'styles.css'),
    `.card {
  colour: red;
  margin: 0px;
  padding: 4px;
  padding: 8px;
}
`
  );

  fs.writeFileSync(
    path.join(fixture, 'verify.js'),
    `const fs = require('node:fs');
fs.writeFileSync('verify-ran.txt', new Date().toISOString());
process.exit(0);
`
  );
}

async function main() {
  writeFixture();

  const store = new Store(path.join(userData, 'smartdebug-state.json'));
  const { project } = store.addProject({
    name: 'demo-project',
    projectPath: fixture,
    settings: {
      verificationCommand: 'node verify.js',
      runCommand: 'npm run dev',
      aiEnabled: true,
    },
  });

  let win = null;
  const backend = createBackend({
    store,
    backupRoot: path.join(userData, 'backups'),
    getWindow: () => win,
  });
  backend.register(ipcMain);
  ipcMain.handle('app:consumeIntent', () => ({ ok: true, data: { intent: null } }));
  ipcMain.handle('background:status', () => ({ ok: true, data: { status: null } }));

  await app.whenReady();

  win = new BrowserWindow({
    width: 1440,
    height: 920,
    show: false,
    backgroundColor: '#0a0d13',
    webPreferences: {
      preload: path.join(projectRoot, 'electron', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: true,
    },
  });

  win.webContents.on('console-message', (event, level, message) => {
    if (level === 3) consoleErrors.push(message);
    if (level === 2) consoleWarnings.push(message);
  });

  await win.loadFile(path.join(projectRoot, 'dist', 'index.html'));
  win.showInactive();
  await sleep(1200);

  const js = (code) => win.webContents.executeJavaScript(code, true);

  async function waitFor(expression, { timeout = 20000, label = 'condition' } = {}) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      try {
        const value = await js(expression);
        if (value) return value;
      } catch {
        /* DOM not ready */
      }
      await sleep(120);
    }
    throw new Error(`Timed out waiting for ${label}`);
  }

  async function setInput(selector, value) {
    await js(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(120);
  }

  async function setSelect(selector, value) {
    await js(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.value = ${JSON.stringify(value)};
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(140);
  }

  async function clickText(selector, text) {
    const clicked = await js(`(() => {
      const nodes = [...document.querySelectorAll(${JSON.stringify(selector)})];
      const target = nodes.find((node) => node.textContent.includes(${JSON.stringify(text)}));
      if (!target) return false;
      target.click();
      return true;
    })()`);
    await sleep(140);
    return clicked;
  }

  async function shot(name) {
    await js(`[...document.querySelectorAll('.toast-close')].forEach((button) => button.click())`);
    try {
      win.webContents.invalidate();
    } catch {
      /* ignore */
    }
    await sleep(420);
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(outputDir, name), image.toPNG());
    console.log(`  SHOT  test-output\\${name}`);
  }

  try {
    console.log('\nSecurity isolation');
    const security = await js(`({
      bridge: typeof window.smartdebug,
      requireType: typeof window.require,
      processType: typeof window.process,
      moduleType: typeof window.module,
      ipcRenderer: typeof window.ipcRenderer
    })`);
    check('preload bridge exposed', security.bridge === 'object');
    check('node require hidden', security.requireType === 'undefined');
    check('node process hidden', security.processType === 'undefined');
    check('node module hidden', security.moduleType === 'undefined');
    check('ipcRenderer hidden', security.ipcRenderer === 'undefined');

    console.log('\nBoot & project');
    await waitFor(`document.querySelector('.brand-text strong')?.textContent === 'SmartDebug'`, { label: 'brand' });
    check('app booted', true);
    check(
      'project listed in sidebar',
      await js(`[...document.querySelectorAll('.project-name')].some((node) => node.textContent === 'demo-project')`)
    );
    check(
      'first-run overview shown',
      (await js(`document.body.innerText`)).toLowerCase().includes('ready to inspect')
    );
    check(
      'scan call to action visible',
      await js(`[...document.querySelectorAll('button')].some((node) => node.textContent.includes('Run first scan'))`)
    );
    await shot('01-overview-first-run.png');

    console.log('\nAdd project form');
    await js(`document.querySelector('[aria-label="Add project"]').click()`);
    await waitFor(`Boolean(document.querySelector('.add-project-modal'))`, { label: 'add project modal' });
    await setInput('.add-project-modal input', fixture);
    await clickText('.add-project-modal .button.primary', 'Add project');
    await waitFor(`!document.querySelector('.add-project-modal')`, { label: 'add project modal closed' });
    const addToast = await js(`[...document.querySelectorAll('.toast')].map((node) => node.textContent).join(' ')`);
    check('existing folder adds without a path error', /already monitored|Project added/.test(addToast), addToast);
    check('no empty path error', !addToast.includes('Choose a project folder first'), addToast);

    console.log('\nProject scan');
    await clickText('button', 'Run first scan');
    await waitFor(`document.querySelectorAll('.stat-card').length === 4 && !document.querySelector('.scan-progress')`, {
      timeout: 45000,
      label: 'scan completion',
    });
    const stats = await js(`[...document.querySelectorAll('.stat-value')].map((node) => node.textContent)`);
    check('four stat cards rendered', stats.length === 4);
    check('errors detected', Number(stats[0]) > 0, stats.join(','));
    check('warnings detected', Number(stats[1]) > 0, stats.join(','));
    check('auto-fixable findings detected', Number(stats[3]) > 0, stats.join(','));
    check(
      'health ring rendered',
      await js(`Boolean(document.querySelector('.health-ring-inner strong'))`)
    );
    check(
      'file list populated',
      (await js(`document.querySelectorAll('.file-row').length`)) > 0
    );
    await shot('02-overview-scanned.png');

    console.log('\nIssues list & filters');
    await clickText('.nav-item', 'Issues');
    await waitFor(`document.querySelectorAll('.issue-row').length > 0`, { label: 'issue rows' });
    const totalRows = await js(`document.querySelectorAll('.issue-row').length`);
    check('issue rows rendered', totalRows > 5, String(totalRows));

    await setInput('.search-input', 'debugger');
    await waitFor(`document.querySelectorAll('.issue-row').length >= 1`, { label: 'search results' });
    const searchText = await js(`document.querySelector('.issue-row')?.textContent ?? ''`);
    check('search narrows findings', searchText.toLowerCase().includes('debugger'), searchText);

    await setInput('.search-input', '');
    await setSelect('.filter-bar select', 'error');
    await sleep(200);
    const severities = await js(`[...document.querySelectorAll('.issue-row .badge')].map((node) => node.textContent.trim())`);
    check('severity filter shows only errors', severities.length > 0 && severities.every((value) => value === 'Error'), severities.join(','));

    await setSelect('.filter-bar select', 'all');
    await js(`document.querySelector('.chip-toggle').click()`);
    await sleep(250);
    const allFixable = await js(`[...document.querySelectorAll('.issue-row')].every((row) => Boolean(row.querySelector('.fix-flag')))`);
    check('fixable filter works', allFixable);

    console.log('\nIssue detail & diff');
    const selectedAppRow = await js(`(() => {
      const row = [...document.querySelectorAll('.issue-row')].find((node) =>
        node.querySelector('.issue-file')?.textContent.startsWith('src/App.jsx')
      );
      if (!row) return false;
      row.click();
      return true;
    })()`);
    check('selected an App.jsx finding', selectedAppRow);
    await waitFor(`Boolean(document.querySelector('.issue-detail'))`, { label: 'issue detail' });
    check(
      'explanation shown',
      (await js(`document.querySelector('.detail-explanation')?.textContent ?? ''`)).length > 20
    );
    check(
      'diff rendered',
      (await js(`document.querySelectorAll('.diff-row').length`)) > 0
    );
    check(
      'verification guidance shown',
      (await js(`document.body.innerText`)).toLowerCase().includes('how to verify')
    );
    await shot('03-issue-detail.png');

    console.log('\nApply fix, backup & verification');
    const originalApp = fs.readFileSync(path.join(fixture, 'src', 'App.jsx'), 'utf8');
    await clickText('.detail-actions button', 'Apply fix');
    await waitFor(`Boolean(document.querySelector('.confirm-modal'))`, { label: 'apply confirmation' });
    check('apply requires confirmation', true);
    await js(`document.querySelector('.confirm-modal .button.primary').click()`);
    await waitFor(`Boolean(document.querySelector('.applied-chip'))`, { label: 'applied state' });
    const appliedApp = fs.readFileSync(path.join(fixture, 'src', 'App.jsx'), 'utf8');
    check('file changed on disk', appliedApp !== originalApp);
    const backupPath = await js(`document.querySelector('.backup-path')?.textContent ?? ''`);
    check('backup recorded', Boolean(backupPath) && fs.existsSync(backupPath.trim()));
    check(
      'status chip shows applied',
      (await js(`document.querySelector('.status-applied')?.textContent ?? ''`)).toLowerCase() === 'applied'
    );
    await shot('04-fix-applied.png');

    await clickText('.detail-section button', 'Run verification');
    await waitFor(`Boolean(document.querySelector('.verify-result'))`, { timeout: 30000, label: 'verification result' });
    const verifyClass = await js(`document.querySelector('.verify-result')?.className ?? ''`);
    check('verification passed', verifyClass.includes('pass'), verifyClass);
    check('verification executed command', fs.existsSync(path.join(fixture, 'verify-ran.txt')));

    console.log('\nRevert from backup');
    await clickText('.detail-actions button', 'Revert from backup');
    await waitFor(`Boolean(document.querySelector('.confirm-modal'))`, { label: 'revert confirmation' });
    await js(`document.querySelector('.confirm-modal .button.danger').click()`);
    await waitFor(`Boolean(document.querySelector('.status-reverted'))`, { label: 'reverted state' });
    const revertedApp = fs.readFileSync(path.join(fixture, 'src', 'App.jsx'), 'utf8');
    check('file restored from backup', revertedApp === originalApp);
    await shot('05-fix-reverted.png');

    console.log('\nReject a suggestion');
    const clickedRejectable = await js(`(() => {
      const rows = [...document.querySelectorAll('.issue-row')];
      const target = rows.find((row) => row.querySelector('.fix-flag') && !row.querySelector('.status'));
      if (!target) return false;
      target.click();
      return true;
    })()`);
    check('found another fixable suggestion', clickedRejectable);
    await waitFor(`Boolean(document.querySelector('.issue-detail'))`, { label: 'second detail' });
    await clickText('.detail-actions button', 'Reject');
    await waitFor(`Boolean(document.querySelector('.status-rejected'))`, { label: 'rejected state' });
    check('reject leaves file untouched', fs.readFileSync(path.join(fixture, 'src', 'App.jsx'), 'utf8') === originalApp);

    console.log('\nRuntime error capture');
    await clickText('.nav-item', 'Runtime');
    await waitFor(`Boolean(document.querySelector('.textarea'))`, { label: 'runtime page' });
    const trace = `TypeError: Cannot read properties of undefined (reading 'sum')\n    at calculate (${path.join(fixture, 'src', 'utils.js')}:2:3)\n    at http://localhost:5173/src/main.jsx:1:1`;
    await setInput('.textarea', trace);
    await clickText('button', 'Analyse stack trace');
    await waitFor(`document.querySelectorAll('.issue-row').length >= 1`, { timeout: 15000, label: 'runtime finding' });
    const runtimeText = await js(`document.querySelector('.issue-row')?.textContent ?? ''`);
    check('runtime error mapped', runtimeText.includes('Cannot read properties'), runtimeText);
    check(
      'runtime result banner shown',
      (await js(`document.querySelector('.runtime-result')?.textContent ?? ''`)).includes('mapped')
    );
    await shot('06-runtime.png');

    console.log('\nAI page (offline)');
    await clickText('.nav-item', 'AI review');
    await waitFor(`document.body.innerText.includes('Local AI review')`, { label: 'ai page' });
    const aiText = await js(`document.body.innerText`);
    check(
      'AI page explains offline mode',
      aiText.includes('Ollama is not running') || /connected/i.test(aiText),
      aiText.includes('Ollama is not running') ? 'offline state' : 'connected state'
    );
    check('AI setup instructions visible', aiText.includes('ollama pull') || aiText.includes('Ollama'));
    await shot('07-ai.png');

    console.log('\nSettings');
    await clickText('.nav-item', 'Settings');
    await waitFor(`document.body.innerText.includes('Verification command')`, { label: 'settings page' });
    const settingsState = await js(`({
      path: [...document.querySelectorAll('.input')].map((node) => node.value).find((value) => value.includes('demo-project')) ?? '',
      verification: [...document.querySelectorAll('.input')].map((node) => node.value).find((value) => value.includes('verify.js')) ?? '',
      about: document.body.innerText.includes('About')
    })`);
    check('project path shown', settingsState.path.includes('demo-project'));
    check('verification command shown', settingsState.verification.includes('node verify.js'));
    check('about section present', settingsState.about);
    await shot('08-settings.png');

    console.log('\nFile watcher');
    await clickText('.nav-item', 'Overview');
    await waitFor(`Boolean(document.querySelector('.watcher-toggle'))`, { label: 'overview' });
    await js(`document.querySelector('.watcher-toggle').click()`);
    await waitFor(`document.querySelector('.watcher-toggle')?.classList.contains('on')`, { label: 'watcher on' });
    check('watcher starts', true);

    // A baseline must exist before the edit, otherwise there is nothing to compare with.
    const preEditBaseline = await js(`window.smartdebug.baseline.create({ projectId: ${JSON.stringify(project.id)} })`);
    check('baseline captured before the edit', preEditBaseline?.ok === true, preEditBaseline?.error?.message ?? '');

    const utilsPath = path.join(fixture, 'src', 'utils.js');
    // Chokidar needs a moment to attach the OS watcher; retry the write in case the first
    // edit lands before the watcher is ready.
    let watcherDetected = false;
    for (let attempt = 0; attempt < 4 && !watcherDetected; attempt += 1) {
      await sleep(attempt === 0 ? 1200 : 3000);
      fs.appendFileSync(utilsPath, '\ndebugger;\n');
      const watcherStart = Date.now();
      while (Date.now() - watcherStart < 8000) {
        const result = await js(`window.smartdebug.analysis.list({ projectId: ${JSON.stringify(project.id)} })`);
        if (
          result?.ok &&
          result.data?.diagnostics?.some(
            (diagnostic) => diagnostic.relativeFile === 'src/utils.js' && diagnostic.ruleId === 'no-debugger'
          )
        ) {
          watcherDetected = true;
          break;
        }
        await sleep(400);
      }
    }
    check('watcher re-analyses changed file', watcherDetected);

    console.log('\nChange list refreshes by itself');
    await clickText('.nav-item', 'Baseline');
    await waitFor(`Boolean(document.querySelector('.baseline-tabs'))`, { label: 'baseline tabs' });
    await clickText('.baseline-tabs .tab', 'Changes');
    await waitFor(
      `[...document.querySelectorAll('.baseline-change-row')].some((row) => row.textContent.includes('src/utils.js'))`,
      { label: 'changed file row' }
    );
    const changeRow = await js(
      `[...document.querySelectorAll('.baseline-change-row')].find((row) => row.textContent.includes('src/utils.js'))?.textContent ?? ''`
    );
    check('edited file shown in the change list', changeRow.includes('modified'), changeRow);
    check('change list shows changed line count', /\+[1-9]\d* \/ -\d+ lines/.test(changeRow), changeRow);
    check('change list shows the changed code', changeRow.includes('debugger;'), changeRow);

    // Replace one line, so the list must show the removed line and the added line.
    fs.writeFileSync(
      path.join(fixture, 'src', 'clean.js'),
      'export function add(a, b) {\n  return a - b;\n}\n'
    );
    await waitFor(
      `[...document.querySelectorAll('.baseline-change-row')].some((row) => row.textContent.includes('src/clean.js') && row.textContent.includes('return a - b'))`,
      { label: 'replaced line row' }
    );
    const cleanRow = await js(
      `[...document.querySelectorAll('.baseline-change-row')].find((row) => row.textContent.includes('src/clean.js'))?.textContent ?? ''`
    );
    check('change list shows the removed line', cleanRow.includes('return a + b'), cleanRow);
    check('change list shows the new line', cleanRow.includes('return a - b'), cleanRow);
    await shot('12-baseline-changes.png');

    await clickText('.nav-item', 'Overview');
    await waitFor(`Boolean(document.querySelector('.watcher-toggle'))`, { label: 'overview again' });
    await js(`document.querySelector('.watcher-toggle').click()`);
    await waitFor(`!document.querySelector('.watcher-toggle')?.classList.contains('on')`, { label: 'watcher off' });
    check('watcher stops', true);

    console.log('\nBaseline page');
    const baselineResponse = await js(
      `window.smartdebug.baseline.create({ projectId: ${JSON.stringify(project.id)} })`
    );
    check('baseline created from the dashboard bridge', baselineResponse?.ok === true, baselineResponse?.error?.message ?? '');
    await clickText('.nav-item', 'Baseline');
    await waitFor(`Boolean(document.querySelector('.baseline-page'))`, { label: 'baseline page' });
    check('baseline banner rendered', Boolean(await js(`document.querySelector('.baseline-banner strong')?.textContent`)));
    check('baseline stats rendered', (await js(`document.querySelectorAll('.baseline-stat').length`)) >= 6);
    await clickText('.baseline-tabs .tab', 'Knowledge map');
    await waitFor(`document.querySelectorAll('.baseline-file').length > 0`, { label: 'knowledge files' });
    check('knowledge map lists files', (await js(`document.querySelectorAll('.baseline-file').length`)) > 0);
    await clickText('.baseline-tabs .tab', 'Changes');
    check(
      'change summary visible',
      (await js(`document.querySelector('.baseline-changes')?.textContent ?? ''`)).includes('New since last check')
    );
    await shot('10-baseline.png');

    console.log('\nRemove project from sidebar');
    await js(`document.querySelector('[aria-label="Remove demo-project"]').click()`);
    await waitFor(`Boolean(document.querySelector('.confirm-modal'))`, { label: 'remove confirmation' });
    check(
      'remove asks for confirmation',
      (await js(`document.querySelector('.confirm-title, #confirm-title')?.textContent ?? ''`)).includes('Remove demo-project')
    );
    await js(`document.querySelector('.confirm-modal .button.danger').click()`);
    await waitFor(`document.querySelectorAll('.project-name').length === 0`, { label: 'project removed' });
    check('project gone from sidebar', (await js(`document.querySelectorAll('.project-name').length`)) === 0);
    const removeToast = await js(`[...document.querySelectorAll('.toast')].map((node) => node.textContent).join(' ')`);
    check('remove toast shown', /Project removed/.test(removeToast), removeToast);
    check('folder still on disk', fs.existsSync(path.join(fixture, 'src', 'App.jsx')));
    await shot('11-project-removed.png');

    console.log('\nConsole health');
    check('no renderer console errors', consoleErrors.length === 0, consoleErrors.slice(0, 2).join(' | '));
    check('no renderer console warnings', consoleWarnings.length === 0, consoleWarnings.slice(0, 2).join(' | '));

    await shot('09-overview-final.png');
  } catch (error) {
    failed += 1;
    failures.push(error.message);
    console.error('\nTEST ERROR:', error);
    try {
      await shot('99-failure.png');
    } catch {
      /* ignore */
    }
  } finally {
    console.log(`\n${passed} passed, ${failed} failed`);
    if (failures.length) console.log('Failures:', failures.join(' | '));
    await backend.shutdown();
    win.destroy();
    app.quit();
    setTimeout(() => process.exit(failed === 0 ? 0 : 1), 400);
  }
}

main().catch((error) => {
  console.error('FATAL:', error);
  process.exit(1);
});
