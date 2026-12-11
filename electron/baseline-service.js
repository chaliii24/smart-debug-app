/**
 * Project intelligence.
 *
 * Connects the local analyzers, the knowledge map and the immutable baseline store:
 * import analysis, change detection, diagnostic origin and guarded restore. Every step
 * runs on this machine and writes only below the SmartDebug user-data folder.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { analyzeProject } from './analyzer/index.js';
import { BaselineStore } from './baseline.js';
import { buildKnowledgeMap, summarizeKnowledge } from './knowledge.js';
import { describeFilesWithAi } from './ai.js';
import { classifyDiagnostics, compareFiles, lineChanges, contextLines } from './changes.js';
import {
  atomicWrite,
  hashContent,
  readSourceFile,
  walkAllProject,
} from './project-files.js';

const MAX_FILES = 2000;

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function relativeOf(project, filePath) {
  return path.relative(project.path, filePath).replace(/\\/g, '/');
}

function likelyCause(diagnostic) {
  if (diagnostic.severity === 'error') {
    return `The change breaks the code at this point, so the file or the build can fail. ${diagnostic.errorType ?? 'A syntax or runtime error'} was reported by ${diagnostic.source ?? 'static analysis'}.`;
  }
  if (diagnostic.severity === 'warning') {
    return 'The change introduced a risky pattern. It may not fail immediately, but it can cause incorrect behaviour later.';
  }
  return 'The change introduced a low-risk improvement opportunity. It is not a failure by itself.';
}

export class ProjectIntelligence {
  constructor({ store, baselineRoot, backupRoot }) {
    this.store = store;
    this.baselines = new BaselineStore(baselineRoot);
    this.backupRoot = backupRoot;
    this.knowledgeCache = new Map();
  }

  /** Read every text file that belongs to the project, with its hash. */
  async collectFiles(project) {
    const filePaths = await walkAllProject(project.path, { limit: MAX_FILES });
    const files = [];
    for (const filePath of filePaths) {
      let content;
      try {
        content = await readSourceFile(filePath);
      } catch {
        continue;
      }
      const relativePath = relativeOf(project, filePath);
      if (!relativePath || relativePath.startsWith('..')) continue;
      files.push({
        path: relativePath,
        content,
        hash: hashContent(content),
        size: Buffer.byteLength(content),
      });
    }
    return files;
  }

  async readPackageJson(project) {
    try {
      return JSON.parse(await fsp.readFile(path.join(project.path, 'package.json'), 'utf8'));
    } catch {
      return null;
    }
  }

  async knowledgeFor(project, files, knowledge = null) {
    const key = project.id;
    if (knowledge) {
      this.knowledgeCache.set(key, knowledge);
      return knowledge;
    }
    if (this.knowledgeCache.has(key)) return this.knowledgeCache.get(key);
    const map = buildKnowledgeMap({
      project,
      files: files.map((file) => ({ path: file.path, content: file.content })),
      packageJson: await this.readPackageJson(project),
    });
    this.knowledgeCache.set(key, map);
    return map;
  }

  /**
   * Analyse the original code and write the first baseline. Called immediately after an
   * import, before any watcher starts. Does nothing if a baseline already exists.
   */
  async ensureBaseline(project, { trigger = 'import', diagnostics = null, files = null } = {}) {
    const existing = await this.baselines.latest(project.id);
    if (existing) {
      const working = await this.baselines.readWorking(project.id);
      if (!working.files?.length) {
        const collected = files ?? (await this.collectFiles(project));
        await this.baselines.saveWorking(project.id, collected);
      }
      return { baseline: existing.manifest, knowledge: existing.knowledge, created: false };
    }

    const collected = files ?? (await this.collectFiles(project));
    const knowledge = await this.knowledgeFor(project, collected);
    let findings = diagnostics;
    if (!findings) {
      const analysis = await analyzeProject(project);
      findings = analysis.diagnostics;
    }

    const created = await this.baselines.create({
      project,
      files: collected,
      diagnostics: findings,
      knowledge,
      kind: 'initial',
      label: 'Original baseline',
      note: trigger === 'import' ? 'Captured during project import.' : 'Captured before monitoring started.',
    });
    await this.baselines.saveWorking(project.id, collected);
    this.knowledgeCache.set(project.id, knowledge);

    return { baseline: created.manifest, knowledge, created: true };
  }

  /**
   * Full import analysis: structure, knowledge map, static diagnostics and the immutable
   * baseline. Anything that fails here is reported, never hidden.
   */
  async importProject(project, { onProgress } = {}) {
    const files = await this.collectFiles(project);
    const knowledge = await this.knowledgeFor(project, files);
    const analysis = await analyzeProject(project, { onProgress });
    const baseline = await this.baselines.create({
      project,
      files,
      diagnostics: analysis.diagnostics,
      knowledge,
      kind: 'initial',
      label: 'Original baseline',
      note: 'Captured during project import, before monitoring started.',
    });
    // The latest known version starts equal to the original baseline.
    await this.baselines.saveWorking(project.id, files, analysis.diagnostics);

    const classification = classifyDiagnostics(
      analysis.diagnostics,
      analysis.diagnostics,
      analysis.diagnostics
    );
    const changes = {
      generatedAt: new Date().toISOString(),
      summary: {
        added: 0,
        modified: 0,
        deleted: 0,
        unchanged: files.length,
        changed: 0,
        comparedFiles: files.length,
      },
      files: [],
      hunks: [],
      baselineVersion: baseline.manifest.id,
      baselineCreatedAt: baseline.manifest.createdAt,
      diagnostics: classification,
    };
    await this.baselines.saveChanges(project.id, changes);

    return {
      baseline: baseline.manifest,
      knowledge: summarizeKnowledge(knowledge),
      analysis: {
        summary: analysis.summary,
        diagnostics: analysis.diagnostics,
        scannedAt: analysis.scannedAt,
        failures: analysis.failures,
      },
      changes,
    };
  }

  latestBaseline(projectId) {
    return this.baselines.latest(projectId);
  }

  static summaryOf(manifest) {
    if (!manifest) return null;
    return {
      id: manifest.id,
      label: manifest.label,
      createdAt: manifest.createdAt,
      fileCount: manifest.fileCount,
      totalBytes: manifest.totalBytes,
      diagnostics: manifest.diagnostics
        ? {
            total: manifest.diagnostics.total,
            error: manifest.diagnostics.error,
            warning: manifest.diagnostics.warning,
          }
        : null,
    };
  }

  async status(projectId) {
    const versions = await this.baselines.list(projectId);
    const original = await this.baselines.original(projectId);
    const latest = versions.length > 0 ? await this.baselines.get(projectId, versions[0].id) : null;
    const changes = await this.baselines.readChanges(projectId);
    const working = await this.baselines.readWorking(projectId);
    return {
      hasBaseline: Boolean(original),
      // The original reference never changes: it answers "did this error exist at import?".
      baseline: ProjectIntelligence.summaryOf(original?.manifest),
      latestVersion: ProjectIntelligence.summaryOf(latest?.manifest),
      knowledge: latest?.knowledge ? summarizeKnowledge(latest.knowledge) : null,
      versions: versions.map((version) => ({
        id: version.id,
        kind: version.kind,
        label: version.label,
        createdAt: version.createdAt,
        fileCount: version.fileCount,
        totalBytes: version.totalBytes,
        diagnostics: version.diagnostics,
      })),
      // The latest known version: file hashes and findings from the last analysis.
      working: {
        savedAt: working.savedAt ?? null,
        fileCount: working.files?.length ?? 0,
        diagnosticCount: working.diagnostics?.length ?? 0,
      },
      changes,
    };
  }

  /** Compute the current diff against the baseline and the last known working state. */
  async compare(project, diagnostics = []) {
    const original = await this.baselines.original(project.id);
    if (!original) return { ok: false, error: 'This project has no baseline yet.' };

    const latest = await this.baselines.latest(project.id);
    const working = await this.baselines.readWorking(project.id);
    const collected = await this.collectFiles(project);
    const byPath = new Map(collected.map((file) => [file.path, file]));

    const changes = await compareFiles({
      baselineFiles: original.manifest.files,
      workingFiles: working.files ?? [],
      currentFiles: collected.map((file) => ({ path: file.path, hash: file.hash })),
      readContent: async ({ path: filePath, source }) => {
        if (source === 'baseline') {
          return this.baselines.readFile(project.id, original.manifest.id, filePath);
        }
        return byPath.get(filePath)?.content ?? null;
      },
    });

    const classification = classifyDiagnostics(
      diagnostics,
      original.manifest.diagnostics?.items ?? [],
      working.diagnostics ?? []
    );
    const knowledge = original.knowledge ?? latest?.knowledge ?? (await this.knowledgeFor(project, collected));
    const changesWithContext = {
      ...changes,
      baselineVersion: original.manifest.id,
      baselineCreatedAt: original.manifest.createdAt,
      latestVersionId: latest?.manifest.id ?? null,
      diagnostics: classification,
      affected: {
        files: changes.files.slice(0, 40).map((file) => file.path),
        functions: this.affectedFunctions(knowledge, changes.files),
      },
    };

    await this.baselines.saveChanges(project.id, changesWithContext);
    return {
      ok: true,
      changes: changesWithContext,
      baseline: original.manifest,
      latestVersion: latest?.manifest ?? null,
    };
  }

  /** Functions in the knowledge map whose lines overlap a changed file range. */
  affectedFunctions(knowledge, files) {
    if (!knowledge) return [];
    const changed = new Map(files.map((file) => [file.path, file]));
    const output = [];
    for (const fn of knowledge.functions) {
      if (output.length >= 40) break;
      const file = changed.get(fn.file);
      if (!file) continue;
      const lines = [...file.addedLines, ...file.removedLines];
      if (lines.length === 0 || lines.some((line) => Math.abs(line - fn.line) <= 40)) {
        output.push({ name: fn.name, file: fn.file, line: fn.line, kind: fn.kind });
      }
    }
    return output;
  }

  /**
   * After a scan or a file change: update the working state, classify every diagnostic and
   * store the change summary. Returns a payload the renderer and the report can use.
   */
  async afterAnalysis(project, diagnostics, { attachToDiagnostics = false } = {}) {
    // Reference 1: the original, immutable baseline. Reference 2: the latest known state.
    const original = await this.baselines.original(project.id);
    const latest = await this.baselines.latest(project.id);
    const working = await this.baselines.readWorking(project.id);
    const collected = await this.collectFiles(project);

    const changes = await compareFiles({
      baselineFiles: original?.manifest.files ?? [],
      workingFiles: working.files ?? [],
      currentFiles: collected.map((file) => ({ path: file.path, hash: file.hash })),
      readContent: async ({ path: filePath, source }) => {
        if (source === 'baseline') {
          if (!original) return null;
          return this.baselines.readFile(project.id, original.manifest.id, filePath);
        }
        return collected.find((file) => file.path === filePath)?.content ?? null;
      },
    });

    const classification = classifyDiagnostics(
      diagnostics,
      original?.manifest?.diagnostics?.items ?? [],
      working.diagnostics ?? []
    );
    const knowledge = original?.knowledge ?? latest?.knowledge ?? (await this.knowledgeFor(project, collected));
    const changedPaths = new Set(changes.files.map((file) => file.path));

    if (attachToDiagnostics) {
      for (const diagnostic of diagnostics) {
        const filePath = String(diagnostic.relativeFile ?? '').replace(/\\/g, '/');
        if (!changedPaths.has(filePath)) continue;
        diagnostic.baseline = await this.contextFor(project, diagnostic, { original, changes, knowledge });
      }
    }

    const payload = {
      ...changes,
      baselineVersion: original?.manifest?.id ?? null,
      baselineCreatedAt: original?.manifest?.createdAt ?? null,
      latestVersionId: latest?.manifest?.id ?? null,
      previousSavedAt: working.savedAt ?? null,
      diagnostics: classification,
      affected: {
        files: changes.files.slice(0, 40).map((file) => file.path),
        functions: this.affectedFunctions(knowledge, changes.files),
      },
    };

    // Use the new findings as the latest known version for the next comparison.
    await this.baselines.saveWorking(project.id, collected, diagnostics);
    await this.baselines.saveChanges(project.id, payload);
    return { payload, classification };
  }

  async contextFor(project, diagnostic, { original = null, changes = null, knowledge = null } = {}) {
    const baseline = original ?? (await this.baselines.original(project.id));
    const relativePath = diagnostic.relativeFile ?? relativeOf(project, diagnostic.file);
    const originalCode = baseline
      ? await this.baselines.readFile(project.id, baseline.manifest.id, relativePath)
      : null;
    let modifiedCode = null;
    try {
      modifiedCode = await readSourceFile(diagnostic.file);
    } catch {
      modifiedCode = null;
    }

    const change = changes?.files?.find((file) => file.path === relativePath);
    const diff =
      typeof originalCode === 'string' && typeof modifiedCode === 'string'
        ? lineChanges(originalCode, modifiedCode)
        : { added: [], removed: [] };
    const knowledgeMap = knowledge ?? this.knowledgeCache.get(project.id) ?? null;
    const relatedFiles = (knowledgeMap?.dependencies ?? [])
      .filter((edge) => edge.from === relativePath || edge.to === relativePath)
      .slice(0, 8)
      .map((edge) => (edge.from === relativePath ? edge.to : edge.from));

    return {
      origin: diagnostic.origin ?? (baseline ? 'introduced' : 'baseline'),
      baselineVersion: baseline?.manifest?.id ?? null,
      baselineCreatedAt: baseline?.manifest?.createdAt ?? null,
      baselineHash: change?.baselineHash ?? null,
      currentHash: change?.hash ?? null,
      changedLines: {
        added: change?.addedLines ?? diff.added,
        removed: change?.removedLines ?? diff.removed,
        total: (change?.addedLines?.length ?? diff.added.length) + (change?.removedLines?.length ?? diff.removed.length),
      },
      originalCode: contextLines(originalCode, diagnostic.line),
      modifiedCode: contextLines(modifiedCode, diagnostic.line),
      originalAvailable: typeof originalCode === 'string',
      likelyCause: likelyCause(diagnostic),
      relatedFiles,
      confidence: diagnostic.confidence,
      suggestedCode: diagnostic.correctedContent ?? null,
    };
  }

/** Read the optional local-AI descriptions. They are stored beside, never inside, a baseline. */
  async readAiKnowledge(projectId) {
    try {
      return JSON.parse(
        await fsp.readFile(path.join(this.baselines.projectDirectory(projectId), 'ai-knowledge.json'), 'utf8')
      );
    } catch {
      return null;
    }
  }

  /**
   * Ask the locally installed Ollama model to describe a few important files. Explicitly
   * requested from the Baseline page, never started automatically.
   */
  async enrichWithAi(project, { model } = {}) {
    const latest = await this.baselines.latest(project.id);
    if (!latest?.knowledge) return { ok: false, error: 'Create a baseline before using AI descriptions.' };

    const files = [];
    for (const entry of latest.knowledge.files) {
      if (files.length >= 6) break;
      if (!entry.functions.length && !entry.components.length && !entry.classes.length) continue;
      const content = await this.baselines.readFile(project.id, latest.manifest.id, entry.path);
      if (typeof content !== 'string') continue;
      files.push({ path: entry.path, content });
    }

    const result = await describeFilesWithAi({ project, files, model });
    if (!result.ok) return result;

    const payload = {
      projectId: project.id,
      baselineVersion: latest.manifest.id,
      generatedAt: new Date().toISOString(),
      model: result.model,
      descriptions: result.descriptions,
      durationMs: result.durationMs,
    };
    await fsp.mkdir(this.baselines.projectDirectory(project.id), { recursive: true });
    const target = path.join(this.baselines.projectDirectory(project.id), 'ai-knowledge.json');
    await fsp.writeFile(`${target}.tmp`, JSON.stringify(payload, null, 2), 'utf8');
    await fsp.rename(`${target}.tmp`, target);
    return { ok: true, ...payload };
  }

  /** Store a new baseline after explicit approval. The old versions stay untouched. */
  async establish(project, { label = '', note = '' } = {}) {
    const files = await this.collectFiles(project);
    const knowledge = buildKnowledgeMap({
      project,
      files: files.map((file) => ({ path: file.path, content: file.content })),
      packageJson: await this.readPackageJson(project),
    });
    const analysis = await analyzeProject(project);
    const created = await this.baselines.create({
      project,
      files,
      diagnostics: analysis.diagnostics,
      knowledge,
      kind: 'manual',
      label: label || `Baseline ${new Date().toLocaleString()}`,
      note: note || 'Created manually after approval.',
    });
    await this.baselines.saveWorking(project.id, files, analysis.diagnostics);
    this.knowledgeCache.set(project.id, knowledge);
    await this.baselines.saveChanges(project.id, {
      generatedAt: new Date().toISOString(),
      summary: { added: 0, modified: 0, deleted: 0, unchanged: files.length, changed: 0, comparedFiles: files.length },
      files: [],
      hunks: [],
      baselineVersion: created.manifest.id,
      diagnostics: { introduced: 0, preExisting: analysis.diagnostics.length, fixedCount: 0, fixed: [], regressions: [] },
    });
    return {
      baseline: created.manifest,
      knowledge: summarizeKnowledge(knowledge),
      analysis: {
        summary: analysis.summary,
        diagnostics: analysis.diagnostics,
        scannedAt: analysis.scannedAt,
        failures: analysis.failures,
      },
    };
  }

  /**
   * Restore one past version into the project folder. Current files are backed up first,
   * files that the snapshot does not contain are left in place, and the baseline itself is
   * never modified.
   */
  async restore(project, versionId, { backupRoot = this.backupRoot } = {}) {
    const version = await this.baselines.get(project.id, versionId);
    if (!version) return { ok: false, error: 'That baseline version was not found for this project.' };

    const backupDirectory = path.join(backupRoot, 'restore', project.id, new Date().toISOString().replace(/[:.]/g, '-'));
    const restored = [];
    const failed = [];

    for (const file of version.manifest.files) {
      const content = await this.baselines.readFile(project.id, version.manifest.id, file.path);
      if (typeof content !== 'string') continue;

      const target = path.resolve(project.path, ...file.path.split('/'));
      if (target !== path.resolve(project.path) && !target.startsWith(`${path.resolve(project.path)}${path.sep}`)) {
        failed.push({ path: file.path, message: 'The path is outside the project.' });
        continue;
      }

      try {
        let current = null;
        try {
          current = await fsp.readFile(target, 'utf8');
        } catch {
          current = null;
        }
        if (current === content) continue;

        if (current !== null) {
          const backupPath = path.join(backupDirectory, ...file.path.split('/'));
          await fsp.mkdir(path.dirname(backupPath), { recursive: true });
          await fsp.copyFile(target, backupPath);
        }
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await atomicWrite(target, content);
        restored.push(file.path);
      } catch (error) {
        failed.push({ path: file.path, message: messageOf(error) });
      }
    }

    const collected = await this.collectFiles(project);
    await this.baselines.saveWorking(project.id, collected);

    return {
      ok: true,
      version: version.manifest.id,
      restored: restored.length,
      files: restored.slice(0, 100),
      failed,
      backupPath: backupDirectory,
      note: 'Files that are not in the snapshot were kept. The baseline was not changed.',
    };
  }
}
