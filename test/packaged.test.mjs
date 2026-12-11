/**
 * Packaged-build smoke test.
 *
 * Launches release/win-unpacked/SmartDebug.exe with an isolated APPDATA and a
 * remote-debugging port, then drives the real renderer through the preload API:
 * add project -> scan -> apply a fix -> verify the file and backup.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const exe = path.resolve('release/win-unpacked/SmartDebug.exe');
const port = 9333 + Math.floor(Math.random() * 200);
const tempRoot = path.join(os.tmpdir(), `smartdebug-packaged-${Date.now()}`);
const appData = path.join(tempRoot, 'appdata');
const projectDir = path.join(tempRoot, 'fixture');

fs.mkdirSync(path.join(projectDir, 'src'), { recursive: true });
fs.mkdirSync(appData, { recursive: true });
fs.writeFileSync(
  path.join(projectDir, 'package.json'),
  JSON.stringify({ name: 'packaged-fixture', version: '1.0.0', scripts: { test: 'node ok.js' } }, null, 2)
);
fs.writeFileSync(path.join(projectDir, 'src', 'App.jsx'), `export default function App() {\n  var label = 'Hello';\n  debugger;\n  return <h1>{label}</h1>;\n}\n`);
fs.writeFileSync(path.join(projectDir, 'ok.js'), 'process.exit(0);\n');

const child = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${appData}`], {
  env: { ...process.env, APPDATA: appData },
  stdio: 'ignore',
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function targets() {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`);
  return response.json();
}

async function waitForTarget(timeout = 25000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      const list = await targets();
      const page = list.find((entry) => entry.type === 'page' && entry.webSocketDebuggerUrl);
      if (page) return page;
    } catch {
      /* not listening yet */
    }
    await sleep(400);
  }
  throw new Error('Remote debugging target did not appear.');
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const pending = new Map();
    let id = 0;

    socket.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          return new Promise((resolveCommand, rejectCommand) => {
            const messageId = ++id;
            pending.set(messageId, { resolve: resolveCommand, reject: rejectCommand });
            socket.send(JSON.stringify({ id: messageId, method, params }));
          });
        },
        close() {
          socket.close();
        },
      });
    });

    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (!message.id) return;
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(message.error.message));
      else entry.resolve(message.result);
    });

    socket.addEventListener('error', () => reject(new Error('WebSocket error')));
  });
}

let socket = null;

try {
  const target = await waitForTarget();
  socket = await connect(target.webSocketDebuggerUrl);
  await socket.send('Runtime.enable');

  const expression = `(async () => {
    const added = await window.smartdebug.projects.add({ name: 'Packaged fixture', path: ${JSON.stringify(projectDir)} });
    if (!added?.ok) return { step: 'add', error: added?.error?.message ?? 'unknown' };
    const projectId = added.data.project.id;
    const scan = await window.smartdebug.analysis.scan({ projectId });
    if (!scan?.ok) return { step: 'scan', error: scan?.error?.message ?? 'unknown' };
    const fixable = scan.data.diagnostics.find((diagnostic) => diagnostic.relativeFile === 'src/App.jsx' && diagnostic.fixAvailable);
    let applied = null;
    if (fixable) applied = await window.smartdebug.fix.apply({ projectId, id: fixable.id });
    return {
      step: 'done',
      total: scan.data.summary.total,
      fixable: scan.data.summary.fixable,
      fixableFile: fixable?.relativeFile ?? null,
      applied: applied?.ok ?? null,
      appliedError: applied?.error?.message ?? null,
      status: applied?.data?.diagnostic?.status ?? null,
      backup: applied?.data?.diagnostic?.backupPath ?? null,
    };
  })()`;

  const evaluation = await socket.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });

  const result = evaluation.result?.value;
  console.log('PACKAGED RESULT:', JSON.stringify(result, null, 2));

  const source = fs.readFileSync(path.join(projectDir, 'src', 'App.jsx'), 'utf8');
  const checks = [
    ['renderer bridge available', Boolean(result)],
    ['project added and scanned', result?.step === 'done'],
    ['findings produced', (result?.total ?? 0) > 0],
    ['fixable finding found', (result?.fixable ?? 0) > 0],
    ['fix applied in packaged build', result?.applied === true],
    ['status is applied', result?.status === 'applied'],
    ['backup path recorded', Boolean(result?.backup)],
    ['backup kept inside the isolated profile', Boolean(result?.backup) && result.backup.startsWith(appData)],
    ['backup exists on disk', Boolean(result?.backup) && fs.existsSync(result.backup)],
    ['source file changed', /(?:let|const) label/.test(source)],
  ];

  let failed = 0;
  for (const [label, ok] of checks) {
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}`);
    if (!ok) failed += 1;
  }

  if (failed > 0) process.exitCode = 1;
} catch (error) {
  console.error('PACKAGED SMOKE FAILED:', error.message);
  process.exitCode = 1;
} finally {
  try {
    socket?.close();
  } catch {
    /* ignore */
  }
  spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  await sleep(800);
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
