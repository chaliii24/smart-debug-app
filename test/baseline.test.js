/**
 * Project import and baseline test.
 *
 * Runs without Electron: ZIP import, the knowledge map, the immutable baseline, change
 * classification and guarded restore are all plain Node modules.
 *
 * Run with: npm run test:baseline
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../electron/store.js';
import { createZipBuffer, extractZip, readZipEntries } from '../electron/zip.js';
import { buildKnowledgeMap } from '../electron/knowledge.js';
import { ProjectIntelligence } from '../electron/baseline-service.js';
import { analyzeProject } from '../electron/analyzer/index.js';
import { lineChanges } from '../electron/changes.js';
import { ProjectWatcher } from '../electron/watcher.js';

const tempRoot = path.join(os.tmpdir(), `smartdebug-baseline-${Date.now()}`);
const fixture = path.join(tempRoot, 'fixture');
const imported = path.join(tempRoot, 'imported');
const userData = path.join(tempRoot, 'userData');
const backupRoot = path.join(userData, 'backups');
const baselineRoot = path.join(userData, 'baselines');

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

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

const FILES = {
  'package.json': JSON.stringify(
    {
      name: 'baseline-fixture',
      version: '1.0.0',
      main: 'src/index.js',
      scripts: { dev: 'vite', test: 'node test/run.js' },
      dependencies: { react: '^19.0.0' },
    },
    null,
    2
  ),
  'index.html': '<html><head><title>Baseline fixture</title></head><body><div id="root"></div></body></html>',
  'README.md': '# Baseline fixture\n',
  'src/index.js': "import { add } from './utils.js';\nimport App from './App.jsx';\n\nconsole.log(add(1, 2), App);\n",
  'src/utils.js': `/** Adds two numbers. */\nexport function add(a, b) {\n  debugger;\n  return a + b;\n}\n\nexport function subtract(a, b) {\n  return a - b;\n}\n`,
  'src/legacy.js': 'export function legacy() {\n  var value = 1;\n  debugger;\n  return value;\n}\n',
  'src/App.jsx': `import { useState } from 'react';\nimport { add } from './utils.js';\n\nexport default function App() {\n  const [value] = useState(0);\n  return <div>{add(1, 2) + value}</div>;\n}\n`,
  'src/db.js': "export const usersQuery = 'SELECT id, name FROM users';\n",
  'schema.sql': 'CREATE TABLE users (\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL,\n  email TEXT\n);\n',
  'tests/utils.test.js': "import { add } from '../src/utils.js';\nconsole.log(add(1, 2) === 3);\n",
  'node_modules/pkg/index.js': 'module.exports = {};\n',
  'dist/bundle.js': 'console.log("built");\n',
  '.git/HEAD': 'ref: refs/heads/main\n',
};

function writeFixture() {
  fs.rmSync(tempRoot, { recursive: true, force: true });
  fs.mkdirSync(userData, { recursive: true });
  for (const [name, content] of Object.entries(FILES)) write(path.join(fixture, name), content);

  const zipFiles = Object.entries(FILES).map(([name, content]) => ({ path: name, content }));
  zipFiles.push({ path: '../escape.txt', content: 'zip slip' });
  return createZipBuffer(zipFiles);
}

async function main() {
  const zip = writeFixture();
  const entries = readZipEntries(zip);
  check('ZIP central directory is readable', entries.length === Object.keys(FILES).length + 1, String(entries.length));

  console.log('\nZIP import');
  const extracted = await extractZip(zip, imported);
  check('project files extracted', extracted.files.length > 5, String(extracted.files.length));
  check('node_modules skipped', !fs.existsSync(path.join(imported, 'node_modules')));
  check('build output skipped', !fs.existsSync(path.join(imported, 'dist')));
  check('git metadata skipped', !fs.existsSync(path.join(imported, '.git')));
  check('zip-slip entry skipped', !fs.existsSync(path.join(tempRoot, 'escape.txt')));
  check('package.json extracted', fs.existsSync(path.join(imported, 'package.json')));

  const store = new Store(path.join(userData, 'smartdebug-state.json'));
  const { project } = store.addProject({ name: 'baseline-fixture', projectPath: imported });
  const pulled = store.getProject(project.id);
  check('project stored locally', pulled?.path === path.resolve(imported));

  console.log('\nKnowledge map');
  const knowledge = buildKnowledgeMap({
    project,
    files: Object.entries(FILES)
      .filter(([name]) => !name.startsWith('node_modules') && !name.startsWith('.git') && !name.startsWith('dist'))
      .map(([name, content]) => ({ path: name, content })),
    packageJson: JSON.parse(FILES['package.json']),
  });
  check('files described', knowledge.files.length > 8, String(knowledge.files.length));
  check('functions detected', knowledge.functions.some((fn) => fn.name === 'add'));
  check('components detected', knowledge.components.some((component) => component.name === 'App'));
  check('imports resolved between files', knowledge.dependencies.some((edge) => edge.from === 'src/index.js' && edge.to === 'src/utils.js'));
  check('external dependency detected', knowledge.externalDependencies.includes('react'));
  check('database table detected', knowledge.database.tables.some((table) => table.name === 'users'));
  check('query detected', knowledge.database.queries.some((query) => /SELECT/i.test(query.statement)));
  check('test file detected', knowledge.tests.includes('tests/utils.test.js'));
  check('entry points detected', knowledge.entryPoints.length >= 2, String(knowledge.entryPoints.length));
  check('package configuration captured', knowledge.package?.name === 'baseline-fixture');

  console.log('\nBaseline capture');
  const intelligence = new ProjectIntelligence({ store, baselineRoot, backupRoot });
  const first = await intelligence.importProject(project);
  const baselineId = first.baseline.id;
  check('baseline created on import', Boolean(baselineId));
  check('baseline is immutable', first.baseline.immutable === true);
  check('baseline stores every project file', first.baseline.fileCount >= 9, String(first.baseline.fileCount));
  check('baseline records diagnostics', first.baseline.diagnostics.total > 0, String(first.baseline.diagnostics.total));
  const storedUtils = await intelligence.baselines.readFile(project.id, baselineId, 'src/utils.js');
  check('baseline stores original source', storedUtils === FILES['src/utils.js']);
  const workingAfterImport = await intelligence.baselines.readWorking(project.id);
  check('latest known version saved', workingAfterImport.files.length > 0);
  check('latest known version keeps its findings', workingAfterImport.diagnostics.length > 0);

  const second = await intelligence.ensureBaseline(project);
  check('existing baseline is reused', second.created === false && second.baseline.id === baselineId);

  console.log('\nChange detection');
  const changedUtils = 'export function add(a, b) {\n  debugger;\n  return a +;\n}\n';
  write(path.join(imported, 'src', 'utils.js'), changedUtils);
  write(path.join(imported, 'src', 'new-file.js'), 'export const created = true;\n');
  fs.rmSync(path.join(imported, 'README.md'));

  const analysis = await analyzeProject(project);
  const { payload, classification } = await intelligence.afterAnalysis(project, analysis.diagnostics, {
    attachToDiagnostics: true,
  });

  const modified = payload.files.find((file) => file.path === 'src/utils.js');
  check('modified file detected', Boolean(modified) && modified.status === 'modified');
  check('added file detected', payload.files.some((file) => file.path === 'src/new-file.js' && file.status === 'added'));
  check('deleted file detected', payload.summary.deleted >= 1, String(payload.summary.deleted));
  check('changed lines recorded', (modified?.addedLines?.length ?? 0) > 0);
  check('classification counts every diagnostic', classification.introduced + classification.preExisting === analysis.diagnostics.length);
  check('new error classified as introduced', analysis.diagnostics.some((diagnostic) => diagnostic.origin === 'introduced' && diagnostic.severity === 'error'));
  check('unchanged file finding stays pre-existing', analysis.diagnostics.some((diagnostic) => diagnostic.origin === 'baseline'));
  check('new finding is new since the last check', classification.newSincePrevious > 0, String(classification.newSincePrevious));
  check(
    'pre-existing finding is not new since the last check',
    analysis.diagnostics.some((diagnostic) => diagnostic.origin === 'baseline' && diagnostic.newSincePrevious === false)
  );

  const introduced = analysis.diagnostics.find((diagnostic) => diagnostic.relativeFile === 'src/utils.js');
  check('introduced finding has baseline context', Boolean(introduced?.baseline));
  check('context shows changed lines', (introduced?.baseline?.changedLines?.added?.length ?? 0) > 0);
  check('context shows original code', String(introduced?.baseline?.originalCode ?? '').includes('return a + b'));
  check('context names a likely cause', String(introduced?.baseline?.likelyCause ?? '').length > 20);
  check('related files resolved', Array.isArray(introduced?.baseline?.relatedFiles));
  check('change summary persisted', (await intelligence.baselines.readChanges(project.id))?.summary?.modified >= 1);

  console.log('\nLine changes');
  const diff = lineChanges('a\nb\nc\n', 'a\nB\nc\nd\n');
  check('line diff marks added lines', diff.added.includes(2) && diff.added.includes(4), JSON.stringify(diff.added));
  check('line diff marks removed lines', diff.removed.includes(2), JSON.stringify(diff.removed));

  console.log('\nNon-lintable file changes');
  write(
    path.join(imported, 'schema.sql'),
    'CREATE TABLE users (\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL,\n  email TEXT NOT NULL\n);\n'
  );
  const sqlCompare = await intelligence.compare(project);
  const sqlFile = sqlCompare.changes.files.find((file) => file.path === 'schema.sql');
  check('SQL edit detected as modified', sqlFile?.status === 'modified', JSON.stringify(sqlCompare.changes.summary));
  check('SQL edit records added and removed lines', (sqlFile?.linesAdded ?? 0) > 0 && (sqlFile?.linesRemoved ?? 0) > 0);
  check(
    'removed line text shown',
    (sqlFile?.preview?.removed ?? []).some((line) => line.text.trim() === 'email TEXT'),
    JSON.stringify(sqlFile?.preview?.removed)
  );
  check(
    'added line text shown',
    (sqlFile?.preview?.added ?? []).some((line) => line.text.trim() === 'email TEXT NOT NULL'),
    JSON.stringify(sqlFile?.preview?.added)
  );

  console.log('\nWatcher covers other languages');
  const watcherEvents = [];
  const watcher = new ProjectWatcher({ onEvent: (event) => watcherEvents.push(event) });
  watcher.start(project);
  await new Promise((resolve) => setTimeout(resolve, 900));
  write(path.join(imported, 'main.py'), 'print(1 + 1)\n');
  const watched = await new Promise((resolve) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (watcherEvents.some((event) => event.relativeFile === 'main.py')) {
        clearInterval(timer);
        resolve(true);
      } else if (Date.now() - start > 6000) {
        clearInterval(timer);
        resolve(false);
      }
    }, 200);
  });
  await watcher.stop();
  check('watcher reports a Python file', watched, JSON.stringify(watcherEvents.map((event) => event.relativeFile)));

  console.log('\nRestore and new baseline');
  const restore = await intelligence.restore(project, baselineId);
  check('restore reports success', restore.ok === true);
  check('restore writes original file', fs.readFileSync(path.join(imported, 'src', 'utils.js'), 'utf8') === FILES['src/utils.js']);
  check('restore kept files that are not in the snapshot', fs.existsSync(path.join(imported, 'src', 'new-file.js')));
  check('restore created a backup of current files', fs.existsSync(restore.backupPath));

  const afterRestore = await intelligence.baselines.get(project.id, baselineId);
  check('baseline was not overwritten by restore', afterRestore.manifest.files.find((file) => file.path === 'src/utils.js')?.hash === first.baseline.files.find((file) => file.path === 'src/utils.js')?.hash);

  await intelligence.establish(project, { label: 'Approved baseline' });
  const versions = await intelligence.baselines.list(project.id);
  check('new baseline appended to history', versions.length === 2, String(versions.length));
  check('previous baseline stays available', versions.some((version) => version.id === baselineId));
  const status = await intelligence.status(project.id);
  check('original baseline pointer stays at import', status.baseline?.id === baselineId, status.baseline?.id);
  check('latest approved version is reported separately', status.latestVersion?.label === 'Approved baseline');
  check('original reference ignores the new baseline', (await intelligence.baselines.original(project.id)).manifest.id === baselineId);
  check('latest known version is reported', status.working?.savedAt !== null && status.working?.fileCount > 0);
  check('status lists versions', status.versions.length === 2);

  console.log('\nPrivacy');
  const serviceFiles = await fsp.readFile('electron/baseline-service.js', 'utf8');
  const aiFiles = await fsp.readFile('electron/knowledge.js', 'utf8');
  check('no network calls in the baseline service', !/fetch\(|https?:\/\//.test(serviceFiles));
  check('no network calls in the knowledge map', !/fetch\(|https?:\/\//.test(aiFiles));

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length) console.log('Failures:', failures.join(' | '));
}

main()
  .catch((error) => {
    console.error('BASELINE TEST FAILED:', error);
    failed += 1;
  })
  .finally(async () => {
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    process.exit(failed === 0 ? 0 : 1);
  });
