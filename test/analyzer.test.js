/**
 * Backend test suite for SmartDebug.
 *
 * Runs under plain Node (no Electron): analyzer, rule engine, runtime parser,
 * store, backup/apply/revert and verification are all Electron-independent.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { analyzeProject, analyzeFile, summarizeAnalysis } from '../electron/analyzer/index.js';
import { runRuleEngine } from '../electron/analyzer/rule-engine.js';
import { parseRuntimeLog } from '../electron/analyzer/runtime.js';
import { analyzeHtml } from '../electron/analyzer/html-analyzer.js';
import { analyzeCss } from '../electron/analyzer/css-analyzer.js';
import { lintFile } from '../electron/analyzer/eslint-runner.js';
import { applyFix, revertFix, runVerification, backupFile } from '../electron/fixer.js';
import { Store } from '../electron/store.js';
import {
  assertInsideProject,
  detectCommands,
  hashContent,
  walkProject,
} from '../electron/project-files.js';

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

function section(name) {
  console.log(`\n${name}`);
}

const tempRoot = path.join(os.tmpdir(), `smartdebug-analyzer-${Date.now()}`);
const projectDir = path.join(tempRoot, 'demo-project');
const backupRoot = path.join(tempRoot, 'backups');
const project = { id: 'test-project', name: 'demo-project', path: projectDir };

const APP_JSX = `import { useState } from 'react';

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
      <a href="https://example.com/help" target="_blank">Help</a>
      <div dangerouslySetInnerHTML={{ __html: '<b>hi</b>' }} />
      <button onClick={() => setCount(count + 1)}>{label}</button>
    </div>
  );
}
`;

const UTILS_JS = `export function sum(values) {
  var total = 0;
  values.forEach(async (value) => {
    total += value;
  });
  return total;
}
`;

const CLEAN_JS = `export function add(a, b) {
  return a + b;
}
`;

const INDEX_HTML = `<html>
  <head><title>Demo</title></head>
  <body>
    <img src="hero.png">
    <div id="panel"></div>
    <div id="panel"></div>
    <a href="javascript:alert(1)">Bad link</a>
    <script src="https://cdn.example.com/lib.js"></script>
    <button onclick="doThing()">Go</button>
  </body>
</html>
`;

const STYLES_CSS = `.card {
  colour: red;
  margin: 0px;
  padding: 4px;
  padding: 8px;
  color: #zzzzzz;
}

.empty {
}
`;

const SECRET_JS = `const apiKey = "sk_live_1234567890";
try {
  doThing();
} catch (error) {}
`;

function writeFixture() {
  fs.rmSync(tempRoot, { recursive: true, force: true });
  fs.mkdirSync(path.join(projectDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(projectDir, 'node_modules', 'ignored-pkg'), { recursive: true });
  fs.mkdirSync(path.join(projectDir, '.cache'), { recursive: true });
  fs.mkdirSync(backupRoot, { recursive: true });

  fs.writeFileSync(
    path.join(projectDir, 'package.json'),
    JSON.stringify({ name: 'demo-project', version: '1.0.0', scripts: { dev: 'vite', test: 'node verify-pass.js' } }, null, 2)
  );
  fs.writeFileSync(path.join(projectDir, 'src', 'App.jsx'), APP_JSX);
  fs.writeFileSync(path.join(projectDir, 'src', 'utils.js'), UTILS_JS);
  fs.writeFileSync(path.join(projectDir, 'src', 'clean.js'), CLEAN_JS);
  fs.writeFileSync(path.join(projectDir, 'src', 'secrets.js'), SECRET_JS);
  fs.writeFileSync(path.join(projectDir, 'index.html'), INDEX_HTML);
  fs.writeFileSync(path.join(projectDir, 'styles.css'), STYLES_CSS);
  fs.writeFileSync(path.join(projectDir, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.writeFileSync(path.join(projectDir, 'node_modules', 'ignored-pkg', 'index.js'), 'debugger;\n');
  fs.writeFileSync(path.join(projectDir, '.cache', 'hidden.js'), 'debugger;\n');

  fs.writeFileSync(
    path.join(projectDir, 'verify-pass.js'),
    "const fs = require('node:fs');\nfs.writeFileSync('verify-ran.txt', 'ok');\nprocess.exit(0);\n"
  );
  fs.writeFileSync(path.join(projectDir, 'verify-fail.js'), 'process.exit(1);\n');
}

function byRule(diagnostics, ruleId) {
  return diagnostics.filter((diagnostic) => diagnostic.ruleId === ruleId);
}

async function main() {
  writeFixture();

  section('Project walking & safety');
  const files = await walkProject(projectDir);
  const relativeFiles = files.map((file) => path.relative(projectDir, file).replace(/\\/g, '/'));
  check('supported files discovered', relativeFiles.includes('src/App.jsx') && relativeFiles.includes('styles.css'));
  check('node_modules ignored', !relativeFiles.some((file) => file.startsWith('node_modules/')));
  check('dot folders ignored', !relativeFiles.some((file) => file.startsWith('.cache/')));
  check('binary files excluded', !relativeFiles.includes('logo.png'));

  let outsideBlocked = false;
  try {
    assertInsideProject(projectDir, path.join(tempRoot, 'outside.js'));
  } catch {
    outsideBlocked = true;
  }
  check('paths outside the project are rejected', outsideBlocked);
  check('paths inside the project are accepted', assertInsideProject(projectDir, path.join(projectDir, 'src', 'App.jsx')).endsWith('App.jsx'));
  check('hashContent is stable', hashContent('abc') === hashContent('abc') && hashContent('abc') !== hashContent('abd'));

  const detected = await detectCommands(projectDir);
  check('run command detected from package.json', detected.runCommand === 'npm run dev');
  check('verification command detected', detected.verificationCommand === 'npm test');

  section('Rule engine (dependency-free fallback)');
  const fallback = runRuleEngine({ content: `${APP_JSX}\n${UTILS_JS}\n${SECRET_JS}`, file: 'src/mixed.jsx', fallback: true });
  const fallbackIds = new Set(fallback.map((issue) => issue.ruleId));
  check('loose equality rule', fallbackIds.has('loose-equality'));
  check('var declaration rule', fallbackIds.has('var-declaration'));
  check('debugger rule', fallbackIds.has('debugger-statement'));
  check('console rule', fallbackIds.has('console-log'));
  check('async forEach rule', fallbackIds.has('async-foreach'));
  check('hardcoded secret rule', fallbackIds.has('hardcoded-secret'));
  check('empty catch rule', fallbackIds.has('empty-catch'));
  check('JSX image alt rule', fallbackIds.has('jsx-img-alt'));
  check('dangerous HTML rule', fallbackIds.has('dangerous-html'));
  check('target blank rule', fallbackIds.has('target-blank-noopener'));

  const debuggerIssue = fallback.find((issue) => issue.ruleId === 'debugger-statement');
  check('debugger is an error with an explanation', debuggerIssue?.severity === 'error' && debuggerIssue.explanation.length > 30);
  check('debugger fix removes the statement', debuggerIssue?.fix?.text === '');
  const equalityIssue = fallback.find((issue) => issue.ruleId === 'loose-equality');
  check('equality fix upgrades to ===', equalityIssue?.fix?.text === '===');
  const secretIssue = fallback.find((issue) => issue.ruleId === 'hardcoded-secret');
  check('secret rule has no mechanical fix', secretIssue && secretIssue.fix === null);
  check('comments are masked', runRuleEngine({ content: '// debugger;\n/* var x = 1 */', file: 'x.js', fallback: true }).length === 0);

  section('ESLint integration');
  const lint = lintFile({ content: APP_JSX, file: path.join(projectDir, 'src', 'App.jsx'), projectRoot: projectDir });
  check('eslint ran', lint.ok);
  const noVar = lint.messages.find((message) => message.ruleId === 'no-var');
  check('no-var reported', Boolean(noVar));
  check('no-var has a real explanation', (noVar?.explanation ?? '').length > 40, noVar?.explanation);
  check('no-var carries a fix range', Array.isArray(noVar?.fix?.range) && typeof noVar?.fix?.text === 'string');
  const eqeqeq = lint.messages.find((message) => message.ruleId === 'eqeqeq');
  check('eqeqeq reported', Boolean(eqeqeq));
  check('eslint explanation is rule-specific', (eqeqeq?.explanation ?? '').includes('Strict equality') || (eqeqeq?.explanation ?? '').includes('coerces'));
  const targetBlank = lint.messages.find((message) => message.ruleId === 'react/jsx-no-target-blank');
  check('react target-blank rule active', Boolean(targetBlank));

  section('HTML analyzer');
  const htmlIssues = analyzeHtml({ content: INDEX_HTML, file: 'index.html' });
  const htmlIds = htmlIssues.map((issue) => issue.ruleId);
  check('missing doctype', htmlIds.includes('html-missing-doctype'));
  check('image alt', htmlIds.includes('html-img-alt'));
  check('duplicate id', htmlIds.includes('duplicate-id'));
  check('javascript: URL', htmlIds.includes('javascript-url'));
  check('remote script', htmlIds.includes('remote-script'));
  check('inline event handler', htmlIds.includes('inline-event-handler'));
  const jsUrl = htmlIssues.find((issue) => issue.ruleId === 'javascript-url');
  check('javascript URL is an error', jsUrl?.severity === 'error');
  check('html issues have explanations', htmlIssues.every((issue) => (issue.explanation ?? '').length > 20));

  section('CSS analyzer');
  const cssIssues = analyzeCss({ content: STYLES_CSS, file: 'styles.css' });
  const cssIds = cssIssues.map((issue) => issue.ruleId);
  check('unknown property', cssIds.includes('unknown-css-property'));
  check('zero with unit', cssIds.includes('css-zero-unit'));
  check('duplicate declaration', cssIds.includes('duplicate-css-property'));
  check('invalid hex colour', cssIds.includes('invalid-hex-color'));
  check('empty rule', cssIds.includes('empty-css-rule'));
  const zero = cssIssues.find((issue) => issue.ruleId === 'css-zero-unit');
  check('zero-unit fix rewrites the value', zero?.fix?.text === 'margin: 0');
  check('CSS parse errors are handled', analyzeCss({ content: '.a { color: ', file: 'x.css' })[0]?.ruleId === 'css-parse-error');

  section('Full project analysis');
  const analysis = await analyzeProject(project);
  check('analysis produced diagnostics', analysis.diagnostics.length > 10, String(analysis.diagnostics.length));
  check('analysis has no failures', analysis.failures.length === 0, JSON.stringify(analysis.failures));
  check('summary counts match', analysis.summary.total === analysis.diagnostics.length);
  check('files scanned', analysis.summary.filesScanned >= 6, String(analysis.summary.filesScanned));
  check('language counts present', Object.keys(analysis.summary.languageCounts).length >= 3, JSON.stringify(analysis.summary.languageCounts));
  check('fixable findings exist', analysis.summary.fixable > 0, String(analysis.summary.fixable));
  check('error severity present', analysis.summary.error > 0);
  check('diagnostics sorted by severity', analysis.diagnostics[0].severity === 'error');
  check('clean file has no findings', !analysis.diagnostics.some((diagnostic) => diagnostic.relativeFile === 'src/clean.js'));

  const appDiagnostics = analysis.diagnostics.filter((diagnostic) => diagnostic.relativeFile === 'src/App.jsx');
  check('App.jsx diagnostics present', appDiagnostics.length >= 4, String(appDiagnostics.length));
  const appNoVar = appDiagnostics.find((diagnostic) => diagnostic.ruleId === 'no-var');
  check('App.jsx no-var is fixable', appNoVar?.fixAvailable === true);
  check('App.jsx fix rewrites var', /(?:let|const) label/.test(appNoVar?.correctedContent ?? ''));
  check('diagnostic keeps original hash', typeof appNoVar?.originalHash === 'string' && appNoVar.originalHash.length === 64);
  check('diagnostic has a snippet', (appNoVar?.originalCode ?? '').includes('var label'));
  check('no duplicate diagnostics', new Set(analysis.diagnostics.map((diagnostic) => diagnostic.id)).size === analysis.diagnostics.length);
  check('summarizeAnalysis agrees', summarizeAnalysis(analysis.diagnostics).total === analysis.diagnostics.length);

  section('Runtime log parsing');
  const utilsPath = path.join(projectDir, 'src', 'utils.js');
  const trace = [
    "Uncaught TypeError: Cannot read properties of undefined (reading 'map')",
    `    at calculate (${utilsPath}:2:3)`,
    '    at http://localhost:5173/src/App.jsx:12:9',
    '    at http://localhost:5173/node_modules/react-dom/client.js:1:1',
    '    at Object.render (node:internal/process/task_queues:1:1)',
  ].join('\n');
  const parsed = parseRuntimeLog(trace, projectDir);
  check('runtime error captured', parsed.errors.length === 1, String(parsed.errors.length));
  check('error type parsed', parsed.errors[0]?.name === 'TypeError');
  check('message parsed', parsed.errors[0]?.message.includes('reading'));
  check('absolute frame mapped', parsed.errors[0]?.file === utilsPath);
  check('frame line and column mapped', parsed.errors[0]?.line === 2 && parsed.errors[0]?.column === 3);
  check('stack kept verbatim', parsed.errors[0]?.stack.includes('Cannot read properties'));
  check('outside frames ignored', parsed.ignoredFrames >= 2, String(parsed.ignoredFrames));

  const relative = parseRuntimeLog('Error: boom\n    at run (src/utils.js:1:1)', projectDir);
  check('relative frame resolved', relative.errors[0]?.file === utilsPath);
  const noFrames = parseRuntimeLog('Error: alone', projectDir);
  check('headers without project frames produce no findings', noFrames.errors.length === 0);

  section('Apply, backup & revert');
  const target = path.join(projectDir, 'src', 'App.jsx');
  const original = await fsp.readFile(target, 'utf8');
  const fileResult = await analyzeFile(project, target);
  const fixable = fileResult.diagnostics.find((diagnostic) => diagnostic.ruleId === 'no-var');
  check('file analysis returns a fixable diagnostic', fixable?.fixAvailable === true);

  const applied = await applyFix({ project, diagnostic: fixable, backupRoot });
  check('apply succeeds', applied.ok === true, applied.error);
  const afterApply = await fsp.readFile(target, 'utf8');
  check('file changed on disk', afterApply !== original);
  check('correction written', /(?:let|const) label/.test(afterApply));
  check('backup exists', Boolean(applied.backupPath) && fs.existsSync(applied.backupPath));
  check('backup lives under the backup root', applied.backupPath?.startsWith(backupRoot));
  check('backup preserves the original', (await fsp.readFile(applied.backupPath, 'utf8')) === original);

  const reverted = await revertFix({ project, file: target, backupPath: applied.backupPath, backupRoot });
  check('revert succeeds', reverted.ok === true, reverted.error);
  check('file restored exactly', (await fsp.readFile(target, 'utf8')) === original);

  const foreignRevert = await revertFix({ project, file: target, backupPath: path.join(tempRoot, 'evil.txt'), backupRoot });
  check('revert rejects unmanaged backups', foreignRevert.ok === false);

  section('Stale suggestion guard');
  const staleDiagnostic = (await analyzeFile(project, target)).diagnostics.find((diagnostic) => diagnostic.ruleId === 'no-var');
  await fsp.appendFile(target, '\n// edited after the scan\n');
  const staleApply = await applyFix({ project, diagnostic: staleDiagnostic, backupRoot });
  check('stale fix is refused', staleApply.ok === false);
  check('stale error explains the problem', /changed after this suggestion/i.test(staleApply.error ?? ''), staleApply.error);
  check('stale fix did not write', (await fsp.readFile(target, 'utf8')).includes('edited after the scan'));
  await fsp.writeFile(target, original, 'utf8');

  const noCode = await applyFix({ project, diagnostic: { file: target }, backupRoot });
  check('fix without corrected code refused', noCode.ok === false);

  section('Backups outside the project');
  const directBackup = await backupFile({ project, file: target, backupRoot });
  check('direct backup created', fs.existsSync(directBackup));
  let backupOutsideBlocked = false;
  try {
    await backupFile({ project, file: path.join(tempRoot, 'outside.js'), backupRoot });
  } catch {
    backupOutsideBlocked = true;
  }
  check('backup outside the project refused', backupOutsideBlocked);

  section('Verification commands');
  const pass = await runVerification({ project, command: 'node verify-pass.js', timeoutMs: 20000 });
  check('passing command detected', pass.passed === true, pass.stderr);
  check('exit code captured', pass.exitCode === 0);
  check('verification ran in the project', fs.existsSync(path.join(projectDir, 'verify-ran.txt')));
  const fail = await runVerification({ project, command: 'node verify-fail.js', timeoutMs: 20000 });
  check('failing command detected', fail.passed === false);
  check('failure exit code captured', fail.exitCode === 1);
  const empty = await runVerification({ project, command: '   ' });
  check('missing command reported', empty.passed === false && /No verification command/i.test(empty.stderr));

  section('Store persistence');
  const statePath = path.join(tempRoot, 'state', 'smartdebug-state.json');
  const store = new Store(statePath);
  check('store starts empty', store.listProjects().length === 0);
  const added = store.addProject({ name: 'demo-project', projectPath: projectDir, settings: { verificationCommand: 'npm test' } });
  check('project added', added.duplicate === false && store.listProjects().length === 1);
  const duplicate = store.addProject({ projectPath: projectDir });
  check('duplicate path detected', duplicate.duplicate === true && store.listProjects().length === 1);
  const updated = store.updateProjectSettings(added.project.id, { name: 'renamed', runCommand: 'npm run dev', aiEnabled: false });
  check('project settings updated', updated.name === 'renamed' && updated.settings.runCommand === 'npm run dev' && updated.settings.aiEnabled === false);
  store.updateSettings({ ollamaModel: 'qwen2.5-coder:7b', aiEnabled: false });
  check('global settings updated', store.getSettings().ollamaModel === 'qwen2.5-coder:7b');

  const reloaded = new Store(statePath);
  check('state persisted to disk', reloaded.listProjects()[0]?.name === 'renamed');
  check('global settings persisted', reloaded.getSettings().ollamaModel === 'qwen2.5-coder:7b');
  check('project removed', reloaded.removeProject(added.project.id) === true && reloaded.listProjects().length === 0);

  fs.rmSync(tempRoot, { recursive: true, force: true });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length) {
    console.log(`Failures: ${failures.join(' | ')}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('\nFATAL:', error);
  process.exitCode = 1;
});
