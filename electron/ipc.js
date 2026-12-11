/**
 * IPC surface. Every privileged operation lives here, behind a fixed channel name and
 * an explicit payload shape. The renderer never receives raw exceptions.
 */
import path from 'node:path';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import { dialog, shell } from 'electron';
import { analyzeFile, analyzeProject, summarizeAnalysis } from './analyzer/index.js';
import { createDiagnostic, summarizeDiagnostic } from './analyzer/diagnostic.js';
import { parseRuntimeLog } from './analyzer/runtime.js';
import { analyzeFileWithAi, getOllamaStatus } from './ai.js';
import { applyFix, revertFix, runVerification } from './fixer.js';
import { detectCommands, isPathInside, normalizeForCompare, readSourceFile, walkProject } from './project-files.js';
import { ProjectWatcher } from './watcher.js';
import { extractZip } from './zip.js';
import { ProjectIntelligence } from './baseline-service.js';
import {
  SUPPORTED_EXTENSIONS,
  fileLabel,
  languageForFile,
} from '../shared/constants.js';

const ok = (data) => ({ ok: true, data });
const fail = (message, code = 'ERROR') => ({ ok: false, error: { code, message } });

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/** A ZIP usually holds one top-level folder. Use it as the project root when present. */
async function resolveImportedRoot(destination) {
  let entries = [];
  try {
    entries = await fsp.readdir(destination, { withFileTypes: true });
  } catch {
    return destination;
  }
  const visible = entries.filter((entry) => !entry.name.startsWith('.'));
  if (visible.length === 1 && visible[0].isDirectory()) {
    const nested = path.join(destination, visible[0].name);
    try {
      const nestedEntries = await fsp.readdir(nested);
      if (nestedEntries.some((name) => name === 'package.json' || name === 'index.html' || name === 'src')) {
        return nested;
      }
    } catch {
      /* fall through */
    }
  }
  return destination;
}

export function createBackend({
  store,
  backupRoot,
  baselineRoot,
  importsRoot,
  getWindow,
  onSeriousDiagnostics,
  onMonitoringChange,
  onSettingsChanged,
}) {
  const analyses = new Map();
  const scanning = new Set();
  const intelligence = new ProjectIntelligence({
    store,
    baselineRoot: baselineRoot ?? path.join(path.dirname(backupRoot), 'baselines'),
    backupRoot,
  });
  const importRoot = importsRoot ?? path.join(path.dirname(backupRoot), 'imports');

  const emit = (channel, payload) => {
    const window = getWindow();
    if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
  };

  const entryFor = (projectId) => analyses.get(projectId) ?? null;

  const summariesOf = (entry) =>
    entry ? [...entry.diagnostics.values()].map(summarizeDiagnostic) : [];

  const refreshSummary = (entry) => {
    entry.summary = summarizeAnalysis([...entry.diagnostics.values()]);
    return entry.summary;
  };

  const removeFileDiagnostics = (entry, file) => {
    const key = normalizeForCompare(file);
    for (const [id, diagnostic] of entry.diagnostics) {
      if (normalizeForCompare(diagnostic.file) === key) entry.diagnostics.delete(id);
    }
  };

  const mergeDiagnostics = (entry, diagnostics) => {
    for (const diagnostic of diagnostics) entry.diagnostics.set(diagnostic.id, diagnostic);
    refreshSummary(entry);
  };

  const ensureEntry = (projectId) => {
    if (!analyses.has(projectId)) {
      analyses.set(projectId, {
        diagnostics: new Map(),
        summary: summarizeAnalysis([]),
        scannedAt: new Date().toISOString(),
        failures: [],
      });
    }
    return analyses.get(projectId);
  };

  const watcher = new ProjectWatcher({
    onEvent: (event) => {
      emit('watcher:event', event);
      void handleFileEvent(event);
    },
  });

  async function handleFileEvent(event) {
    if (!event?.projectId || event.type === 'error') return;
    const project = store.getProject(event.projectId);
    if (!project) return;
    const entry = ensureEntry(event.projectId);
    if (!project) return;

    if (event.type === 'unlink') {
      removeFileDiagnostics(entry, event.file);
      refreshSummary(entry);
      await trackChanges(project, entry);
      emit('analysis:updated', {
        projectId: project.id,
        summary: entry.summary,
        diagnostics: summariesOf(entry),
        scannedAt: entry.scannedAt,
        changedFile: event.relativeFile,
        changes: entry.changes,
      });
      return;
    }

    let result;
    try {
      result = await analyzeFile(project, event.file);
    } catch (error) {
      emit('analysis:error', {
        projectId: project.id,
        file: event.relativeFile,
        message: messageOf(error),
      });
      return;
    }
    if (!result.skipped) {
      removeFileDiagnostics(entry, event.file);
      mergeDiagnostics(entry, result.diagnostics);
    }

    // A file SmartDebug cannot lint still belongs to the project: record the edit so the
    // change list and the baseline stay correct.
    await trackChanges(project, entry);

    emit('analysis:updated', {
      projectId: project.id,
      summary: entry.summary,
      diagnostics: summariesOf(entry),
      scannedAt: entry.scannedAt,
      changedFile: event.relativeFile,
      changes: entry.changes,
    });

    if (!result.skipped && result.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
      try {
        await onSeriousDiagnostics?.({
          project,
          diagnostics: result.diagnostics,
          summary: entry.summary,
        });
      } catch {
        /* Notifications and reports must never block analysis. */
      }
    }
  }

  async function trackChanges(project, entry) {
    // Compare with the baseline and the previous state, then mark what is new.
    try {
      const { payload } = await intelligence.afterAnalysis(project, [...entry.diagnostics.values()], {
        attachToDiagnostics: true,
      });
      entry.changes = payload;
    } catch {
      /* A missing baseline is handled by the startup scan. */
    }
  }

  /**
   * Analyse a whole project and replace the cached entry. Runs without a renderer, so the
   * background agent can use it when no dashboard window exists.
   */
  function setEntry(project, diagnostics, summary, scannedAt, failures = []) {
    const entry = {
      diagnostics: new Map(diagnostics.map((diagnostic) => [diagnostic.id, diagnostic])),
      summary,
      scannedAt,
      failures,
      changes: null,
    };
    analyses.set(project.id, entry);
    return entry;
  }

  async function scanProject(project, { onProgress } = {}) {
    if (scanning.has(project.id)) return { busy: true };
    scanning.add(project.id);
    try {
      const result = await analyzeProject(project, { onProgress });
      const entry = setEntry(project, result.diagnostics, result.summary, result.scannedAt, result.failures);

      // Origin and change tracking are best-effort: a baseline problem must not hide findings.
      try {
        const { payload } = await intelligence.afterAnalysis(project, result.diagnostics, {
          attachToDiagnostics: true,
        });
        entry.changes = payload;
      } catch (error) {
        entry.changes = { error: messageOf(error) };
      }

      return {
        busy: false,
        payload: {
          projectId: project.id,
          summary: entry.summary,
          diagnostics: summariesOf(entry),
          scannedAt: entry.scannedAt,
          failures: entry.failures,
          changes: entry.changes,
        },
      };
    } finally {
      scanning.delete(project.id);
    }
  }

  function register(ipcMain) {
    const handle = (channel, fn) => {
      ipcMain.handle(channel, async (event, payload) => {
        try {
          return await fn(event, payload ?? {});
        } catch (error) {
          return fail(messageOf(error));
        }
      });
    };

    handle('app:meta', () => {
      return ok({
        name: 'SmartDebug',
        version: '1.0.0',
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        node: process.versions.node,
        platform: process.platform,
        backupRoot,
        supportedExtensions: SUPPORTED_EXTENSIONS,
        ollamaEndpoint: 'http://127.0.0.1:11434',
      });
    });

    handle('app:openBackups', async () => {
      const error = await shell.openPath(backupRoot);
      return error ? fail(error) : ok({ opened: true });
    });

    handle('projects:list', () => ok({ projects: store.listProjects() }));

    handle('projects:browse', async (event) => {
      const window = getWindow();
      const result = await dialog.showOpenDialog(window, {
        title: 'Choose a project folder to monitor',
        properties: ['openDirectory'],
        buttonLabel: 'Monitor this folder',
      });
      if (result.canceled || result.filePaths.length === 0) return ok({ path: null });
      return ok({ path: result.filePaths[0] });
    });

    handle('projects:add', async (_event, payload) => {
      const projectPath = String(payload.path ?? '').trim();
      if (!projectPath) return fail('Choose a project folder first.', 'INVALID_PATH');

      let stat;
      try {
        stat = await fsp.stat(projectPath);
      } catch {
        return fail('That folder does not exist or cannot be read.', 'INVALID_PATH');
      }
      if (!stat.isDirectory()) return fail('The selected path is not a folder.', 'INVALID_PATH');

      const detected = await detectCommands(projectPath);
      const { project, duplicate } = store.addProject({
        name: payload.name || detected.projectName,
        projectPath,
        settings: {
          runCommand: detected.runCommand,
          verificationCommand: detected.verificationCommand,
          aiEnabled: true,
        },
      });

      // Capture the original code before any monitoring starts.
      let baseline = null;
      if (!duplicate) {
        try {
          emit('analysis:progress', {
            projectId: project.id,
            phase: 'baseline',
            current: 0,
            total: 0,
            relativeFile: 'Reading the original project…',
          });
          const imported = await intelligence.importProject(project, {
            onProgress: (progress) => emit('analysis:progress', { projectId: project.id, ...progress }),
          });
          baseline = imported.baseline;
          const entry = setEntry(
            project,
            imported.analysis.diagnostics ?? [],
            imported.analysis.summary,
            imported.analysis.scannedAt,
            imported.analysis.failures ?? []
          );
          entry.changes = imported.changes;
          emit('analysis:complete', {
            projectId: project.id,
            summary: entry.summary,
            diagnostics: summariesOf(entry),
            scannedAt: entry.scannedAt,
            failures: entry.failures,
            changes: entry.changes,
          });
        } catch (error) {
          baseline = { error: messageOf(error) };
        }
      }

      const baselineInfo = baseline && !baseline.error
        ? {
            id: baseline.id,
            label: baseline.label,
            createdAt: baseline.createdAt,
            fileCount: baseline.fileCount,
            totalBytes: baseline.totalBytes,
          }
        : baseline;
      return ok({ project, duplicate, detected, baseline: baselineInfo });
    });

    handle('projects:importZip', async (event) => {
      const window = getWindow();
      const result = await dialog.showOpenDialog(window, {
        title: 'Import a project ZIP',
        properties: ['openFile'],
        buttonLabel: 'Import project',
        filters: [{ name: 'ZIP archive', extensions: ['zip'] }],
      });
      if (result.canceled || result.filePaths.length === 0) return ok({ cancelled: true });

      const archivePath = result.filePaths[0];
      let buffer;
      try {
        buffer = await fsp.readFile(archivePath);
      } catch (error) {
        return fail(`Could not read the ZIP file: ${messageOf(error)}`, 'READ_ERROR');
      }

      const destination = path.join(importRoot, crypto.randomUUID());
      let extracted;
      try {
        extracted = await extractZip(buffer, destination);
      } catch (error) {
        return fail(messageOf(error), 'INVALID_ZIP');
      }
      if (extracted.files.length === 0) {
        return fail('The ZIP archive contains no project files.', 'EMPTY_ZIP');
      }

      const projectPath = await resolveImportedRoot(destination);
      const detected = await detectCommands(projectPath);
      const { project, duplicate } = store.addProject({
        name: path.basename(projectPath) || 'Imported project',
        projectPath,
        settings: {
          runCommand: detected.runCommand,
          verificationCommand: detected.verificationCommand,
          aiEnabled: true,
        },
      });

      if (duplicate) {
        return ok({
          project,
          duplicate: true,
          extracted: { files: extracted.files.length, skipped: extracted.skipped },
          archivePath,
        });
      }

      emit('analysis:progress', {
        projectId: project.id,
        phase: 'baseline',
        current: 0,
        total: 0,
        relativeFile: 'Analysing the original project…',
      });

      let imported = null;
      let baselineError = null;
      try {
        imported = await intelligence.importProject(project, {
          onProgress: (progress) => {
            if (!event.sender.isDestroyed()) {
              event.sender.send('analysis:progress', { projectId: project.id, ...progress });
            }
          },
        });
        if (imported?.analysis?.diagnostics) {
          const entry = setEntry(
            project,
            imported.analysis.diagnostics,
            imported.analysis.summary,
            imported.analysis.scannedAt,
            imported.analysis.failures ?? []
          );
          entry.changes = imported.changes;
          emit('analysis:complete', {
            projectId: project.id,
            summary: entry.summary,
            diagnostics: summariesOf(entry),
            scannedAt: entry.scannedAt,
            failures: entry.failures,
            changes: entry.changes,
          });
        }
      } catch (error) {
        baselineError = messageOf(error);
      }

      return ok({
        project,
        duplicate: false,
        archivePath,
        extracted: { files: extracted.files.length, skipped: extracted.skipped },
        baseline: imported?.baseline
          ? {
              id: imported.baseline.id,
              label: imported.baseline.label,
              createdAt: imported.baseline.createdAt,
              fileCount: imported.baseline.fileCount,
              totalBytes: imported.baseline.totalBytes,
            }
          : null,
        baselineError,
        analysis: imported?.analysis
          ? { summary: imported.analysis.summary, scannedAt: imported.analysis.scannedAt }
          : null,
        knowledge: imported?.knowledge ?? null,
      });
    });

    handle('projects:remove', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      if (watcher.running && watcher.project?.id === project.id) {
        await watcher.stop();
        onMonitoringChange?.({ running: false, projectId: null });
      }
      analyses.delete(project.id);
      const removed = store.removeProject(project.id);
      return removed ? ok({ removed: true }) : fail('Project not found.', 'NOT_FOUND');
    });

    handle('projects:update', (_event, payload) => {
      const updated = store.updateProjectSettings(payload.projectId, payload.settings ?? {});
      return updated ? ok({ project: updated }) : fail('Project not found.', 'NOT_FOUND');
    });

    handle('projects:reveal', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      const error = await shell.openPath(project.path);
      return error ? fail(error) : ok({ opened: true });
    });

    handle('projects:detect', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      return ok({ detected: await detectCommands(project.path) });
    });

    handle('settings:get', () => ok({ settings: store.getSettings() }));

    handle('settings:update', (_event, payload) => {
      const settings = store.updateSettings(payload.settings ?? {});
      try {
        onSettingsChanged?.(settings);
      } catch {
        /* Settings were saved; listeners must not break the response. */
      }
      return ok({ settings });
    });

    handle('baseline:status', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      return ok(await intelligence.status(project.id));
    });

    handle('baseline:list', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      const versions = await intelligence.baselines.list(project.id);
      return ok({ versions, currentVersionId: versions[0]?.id ?? null });
    });

    handle('baseline:get', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      const version = await intelligence.baselines.get(project.id, payload.versionId);
      if (!version) return fail('That baseline version was not found for this project.', 'NOT_FOUND');
      return ok({ manifest: version.manifest, knowledge: version.knowledge });
    });

    handle('baseline:compare', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      const entry = entryFor(project.id);
      const diagnostics = entry ? [...entry.diagnostics.values()] : [];
      const result = await intelligence.compare(project, diagnostics);
      if (!result.ok) return fail(result.error, 'NO_BASELINE');
      return ok({ changes: result.changes, baseline: result.baseline });
    });

    handle('baseline:create', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      if (scanning.has(project.id)) return fail('Wait for the current scan to finish.', 'BUSY');
      const result = await intelligence.establish(project, {
        label: payload.label,
        note: payload.note,
      });
      const entry = setEntry(
        project,
        result.analysis.diagnostics,
        result.analysis.summary,
        result.analysis.scannedAt,
        result.analysis.failures ?? []
      );
      const { payload: changePayload } = await intelligence.afterAnalysis(project, result.analysis.diagnostics, {
        attachToDiagnostics: true,
      });
      entry.changes = changePayload;
      emit('analysis:complete', {
        projectId: project.id,
        summary: entry.summary,
        diagnostics: summariesOf(entry),
        scannedAt: entry.scannedAt,
        failures: entry.failures,
        changes: entry.changes,
      });
      return ok({ baseline: result.baseline, knowledge: result.knowledge, changes: changePayload });
    });

    handle('baseline:restore', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      if (scanning.has(project.id)) return fail('Wait for the current scan to finish.', 'BUSY');
      const result = await intelligence.restore(project, payload.versionId);
      if (!result.ok) return fail(result.error, 'RESTORE_FAILED');
      const scan = await scanProject(project);
      if (scan.payload) emit('analysis:complete', scan.payload);
      return ok({ restore: result, analysis: scan.payload ?? null });
    });

    handle('baseline:openFolder', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      const error = await shell.openPath(intelligence.baselines.projectDirectory(project.id));
      return error ? fail(error) : ok({ opened: true });
    });

    handle('knowledge:get', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      const latest = await intelligence.latestBaseline(project.id);
      if (!latest?.knowledge) return fail('No knowledge map yet. Import the project first.', 'NO_KNOWLEDGE');
      return ok({
        knowledge: latest.knowledge,
        versionId: latest.manifest.id,
        ai: await intelligence.readAiKnowledge(project.id),
      });
    });

    handle('knowledge:enrich', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      if (project.settings.aiEnabled === false || store.getSettings().aiEnabled === false) {
        return fail('AI review is disabled for this project.', 'AI_DISABLED');
      }
      const settings = store.getSettings();
      const result = await intelligence.enrichWithAi(project, {
        model: payload.model || settings.ollamaModel || undefined,
      });
      if (!result.ok) return fail(result.error ?? 'The local model could not describe the files.', 'AI_ERROR');
      return ok(result);
    });

    handle('analysis:scan', async (event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      if (scanning.has(project.id)) return fail('A scan is already running for this project.', 'BUSY');

      emit('analysis:progress', { projectId: project.id, phase: 'starting', current: 0, total: 0 });
      const result = await scanProject(project, {
        onProgress: (progress) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send('analysis:progress', { projectId: project.id, ...progress });
          }
        },
      });
      if (result.busy) return fail('A scan is already running for this project.', 'BUSY');

      emit('analysis:complete', result.payload);
      return ok(result.payload);
    });

    handle('analysis:file', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      const file = path.resolve(String(payload.file ?? ''));
      if (!isPathInside(project.path, file)) {
        return fail('The file is outside the monitored project.', 'OUTSIDE_PROJECT');
      }

      const result = await analyzeFile(project, file);
      if (result.skipped) return fail(result.reason ?? 'File skipped.', 'SKIPPED');

      const entry = ensureEntry(project.id);
      removeFileDiagnostics(entry, file);
      mergeDiagnostics(entry, result.diagnostics);
      entry.scannedAt = new Date().toISOString();

      return ok({
        projectId: project.id,
        summary: entry.summary,
        diagnostics: summariesOf(entry),
        scannedAt: entry.scannedAt,
      });
    });

    handle('analysis:list', (_event, payload) => {
      const entry = entryFor(payload.projectId);
      if (!entry) return ok(null);
      return ok({
        projectId: payload.projectId,
        summary: entry.summary,
        diagnostics: summariesOf(entry),
        scannedAt: entry.scannedAt,
        failures: entry.failures,
      });
    });

    handle('analysis:files', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      try {
        const files = await walkProject(project.path);
        return ok({
          files: files.map((file) => ({
            file,
            relativeFile: fileLabel(project.path, file),
          })),
        });
      } catch (error) {
        return fail(messageOf(error));
      }
    });

    handle('analysis:get', async (_event, payload) => {
      const entry = entryFor(payload.projectId);
      const diagnostic = entry?.diagnostics.get(payload.id);
      if (!diagnostic) return fail('Suggestion not found. Re-scan the project.', 'NOT_FOUND');

      // Include the baseline context, so the detail panel can show original code and origin.
      if (!diagnostic.baseline) {
        const project = store.getProject(payload.projectId);
        if (project) {
          try {
            diagnostic.baseline = await intelligence.contextFor(project, diagnostic);
          } catch {
            /* Context is optional; the finding itself is still valid. */
          }
        }
      }
      return ok({ diagnostic });
    });

    handle('analysis:clear', (_event, payload) => {
      analyses.delete(payload.projectId);
      return ok({ cleared: true });
    });

    handle('fix:apply', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      const entry = entryFor(payload.projectId);
      const diagnostic = entry?.diagnostics.get(payload.id);
      if (!diagnostic) return fail('Suggestion not found. Re-scan the project.', 'NOT_FOUND');

      watcher.suppress(1500);
      const result = await applyFix({ project, diagnostic, backupRoot });
      if (!result.ok) return fail(result.error);

      diagnostic.status = 'applied';
      diagnostic.appliedAt = result.appliedAt;
      diagnostic.backupPath = result.backupPath;
      refreshSummary(entry);

      return ok({
        diagnostic: summarizeDiagnostic(diagnostic),
        backupPath: result.backupPath,
        appliedAt: result.appliedAt,
        file: result.file,
      });
    });

    handle('fix:reject', (_event, payload) => {
      const entry = entryFor(payload.projectId);
      const diagnostic = entry?.diagnostics.get(payload.id);
      if (!diagnostic) return fail('Suggestion not found.', 'NOT_FOUND');
      diagnostic.status = 'rejected';
      refreshSummary(entry);
      return ok({ diagnostic: summarizeDiagnostic(diagnostic) });
    });

    handle('fix:revert', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      const entry = entryFor(payload.projectId);
      const diagnostic = entry?.diagnostics.get(payload.id);
      if (!diagnostic?.backupPath) return fail('No backup is associated with this suggestion.', 'NO_BACKUP');

      watcher.suppress(1500);
      const result = await revertFix({
        project,
        file: diagnostic.file,
        backupPath: diagnostic.backupPath,
        backupRoot,
      });
      if (!result.ok) return fail(result.error);

      diagnostic.status = 'reverted';
      diagnostic.appliedAt = null;
      refreshSummary(entry);
      return ok({ diagnostic: summarizeDiagnostic(diagnostic) });
    });

    handle('verify:run', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      const command = String(payload.command ?? project.settings.verificationCommand ?? '').trim();
      if (!command) {
        return fail(
          'No verification command is configured. Add one in Settings, for example "npm test".',
          'NO_COMMAND'
        );
      }

      const result = await runVerification({ project, command });
      const entry = entryFor(payload.projectId);
      const diagnostic = payload.diagnosticId ? entry?.diagnostics.get(payload.diagnosticId) : null;
      if (diagnostic) {
        diagnostic.verificationResult = result;
        refreshSummary(entry);
      }
      return ok({ result });
    });

    handle('runtime:ingest', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      const text = String(payload.text ?? '');
      if (!text.trim()) return fail('Paste a console error or stack trace first.', 'EMPTY');

      const parsed = parseRuntimeLog(text, project.path);
      if (parsed.errors.length === 0) {
        return ok({
          errors: 0,
          ignoredFrames: parsed.ignoredFrames,
          diagnostics: [],
          message: 'No stack frames pointed at files inside this project.',
        });
      }

      const entry = ensureEntry(project.id);
      const created = [];
      for (const error of parsed.errors) {
        let content = '';
        try {
          content = await readSourceFile(error.file);
        } catch {
          content = '';
        }

        const diagnostic = createDiagnostic({
          project,
          file: error.file,
          source: 'runtime',
          errorType: error.name,
          severity: 'error',
          ruleId: 'runtime-error',
          description: error.message || error.name,
          line: error.line,
          column: error.column,
          originalContent: content,
          correctedContent: null,
          explanation:
            'This error was reported at runtime. Inspect the stack trace, then use AI review for a suggested correction or fix it manually.',
          confidence: 0.95,
          stackTrace: error.stack,
          verification:
            'Reproduce the original action after the fix and confirm the console no longer reports this error.',
        });
        diagnostic.originalHash = null;
        entry.diagnostics.set(diagnostic.id, diagnostic);
        created.push(summarizeDiagnostic(diagnostic));
      }

      refreshSummary(entry);
      return ok({
        errors: parsed.errors.length,
        ignoredFrames: parsed.ignoredFrames,
        created: created.length,
        diagnostics: summariesOf(entry),
        summary: entry.summary,
      });
    });

    handle('ai:status', async () => ok({ status: await getOllamaStatus() }));

    handle('ai:analyze', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      const file = path.resolve(String(payload.file ?? ''));
      if (!isPathInside(project.path, file)) {
        return fail('The file is outside the monitored project.', 'OUTSIDE_PROJECT');
      }
      if (project.settings.aiEnabled === false) {
        return fail('AI review is disabled for this project.', 'AI_DISABLED');
      }

      const settings = store.getSettings();
      const entry = entryFor(project.id);
      const existing = entry
        ? [...entry.diagnostics.values()].filter(
            (diagnostic) => normalizeForCompare(diagnostic.file) === normalizeForCompare(file)
          )
        : [];

      const result = await analyzeFileWithAi({
        project,
        file,
        diagnostics: existing,
        model: payload.model || settings.ollamaModel || undefined,
      });

      if (!result.ok) return fail(result.error ?? 'AI analysis failed.', 'AI_ERROR');

      const entryOut = ensureEntry(project.id);
      mergeDiagnostics(entryOut, result.diagnostics);
      return ok({
        projectId: project.id,
        created: result.diagnostics.length,
        diagnostics: summariesOf(entryOut),
        model: result.model,
        durationMs: result.durationMs,
        summary: entryOut.summary,
      });
    });

    handle('watcher:start', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      const state = watcher.start(project);
      onMonitoringChange?.({ running: true, projectId: project.id });
      return ok({ ...state, projectId: project.id });
    });

    handle('watcher:stop', async () => {
      const state = await watcher.stop();
      onMonitoringChange?.({ running: false, projectId: null });
      return ok(state);
    });

    handle('watcher:status', () => {
      return ok({
        running: watcher.running,
        projectId: watcher.project?.id ?? null,
      });
    });

    handle('file:preview', async (_event, payload) => {
      const project = store.getProject(payload.projectId);
      if (!project) return fail('Project not found.', 'NOT_FOUND');
      const file = path.resolve(String(payload.file ?? ''));
      if (!isPathInside(project.path, file)) {
        return fail('The file is outside the monitored project.', 'OUTSIDE_PROJECT');
      }
      try {
        const content = await readSourceFile(file);
        return ok({
          file,
          relativeFile: fileLabel(project.path, file),
          language: languageForFile(file),
          content,
        });
      } catch (error) {
        return fail(messageOf(error));
      }
    });
  }

  async function shutdown() {
    await watcher.stop();
    analyses.clear();
  }

  return {
    register,
    watcher,
    analyses,
    shutdown,
    emit,
    scanProject,
    getEntry: (projectId) => analyses.get(projectId) ?? null,
    listAnalysis: (projectId) => {
      const entry = analyses.get(projectId);
      if (!entry) return null;
      return {
        projectId,
        summary: entry.summary,
        diagnostics: summariesOf(entry),
        scannedAt: entry.scannedAt,
        failures: entry.failures,
      };
    },
    scanProjectById: async (projectId) => {
      const project = store.getProject(projectId);
      if (!project) return null;
      const result = await scanProject(project);
      return result.busy ? null : result.payload;
    },
    getStore: () => store,
    intelligence,
    ensureBaseline: (project) => intelligence.ensureBaseline(project),
    compareProject: (project) => {
      const entry = analyses.get(project.id);
      return intelligence.compare(project, entry ? [...entry.diagnostics.values()] : []);
    },
  };
}
