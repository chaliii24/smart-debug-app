/**
 * Immutable baseline storage.
 *
 * A baseline is a full copy of the project files plus a manifest of hashes, diagnostics
 * and the knowledge map, written once under %APPDATA%/SmartDebug/baselines/<projectId>.
 * Baselines are never edited: a new scan creates a new version and the first version is
 * kept forever. A separate "working" file records the last known state so SmartDebug can
 * tell a new change apart from a change it has already seen.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { hashContent } from './project-files.js';
import { languageForFile } from '../shared/constants.js';

export const MAX_BASELINE_FILES = 2000;
export const MAX_VERSIONS = 40;

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function safeId(value) {
  return String(value ?? '').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 60);
}

function compactDiagnostic(diagnostic) {
  return {
    id: diagnostic.id,
    file: diagnostic.relativeFile ?? diagnostic.file,
    severity: diagnostic.severity,
    ruleId: diagnostic.ruleId ?? null,
    errorType: diagnostic.errorType ?? null,
    source: diagnostic.source ?? 'static',
    description: String(diagnostic.description ?? '').slice(0, 300),
    line: diagnostic.line ?? 1,
    column: diagnostic.column ?? 1,
  };
}

async function writeJson(filePath, value) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.tmp`;
  await fsp.writeFile(temp, JSON.stringify(value, null, 2), 'utf8');
  await fsp.rename(temp, filePath);
}

async function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(await fsp.readFile(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export class BaselineStore {
  constructor(root) {
    this.root = root;
  }

  projectDirectory(projectId) {
    return path.join(this.root, safeId(projectId));
  }

  versionsDirectory(projectId) {
    return path.join(this.projectDirectory(projectId), 'versions');
  }

  versionDirectory(projectId, versionId) {
    return path.join(this.versionsDirectory(projectId), safeId(versionId));
  }

  async index(projectId) {
    return await readJson(path.join(this.projectDirectory(projectId), 'index.json'), null);
  }

  async list(projectId) {
    const index = await this.index(projectId);
    return Array.isArray(index?.versions) ? index.versions : [];
  }

  /**
   * The original baseline: the code captured during import. This pointer is written once
   * and never changes, even when the user approves a new baseline later.
   */
  async original(projectId) {
    const index = await this.index(projectId);
    const versions = Array.isArray(index?.versions) ? index.versions : [];
    let versionId = index?.originalVersionId ?? null;
    if (!versionId) {
      const oldestInitial = [...versions].reverse().find((version) => version.kind === 'initial');
      versionId = oldestInitial?.id ?? versions[versions.length - 1]?.id ?? null;
    }
    if (!versionId) return null;
    return this.get(projectId, versionId);
  }

  async latest(projectId) {
    const versions = await this.list(projectId);
    if (versions.length === 0) return null;
    return this.get(projectId, versions[0].id);
  }

  async get(projectId, versionId) {
    const versions = await this.list(projectId);
    const summary = versionId
      ? versions.find((version) => version.id === versionId)
      : versions[0];
    if (!summary) return null;

    const directory = this.versionDirectory(projectId, summary.id);
    const manifest = await readJson(path.join(directory, 'manifest.json'), null);
    if (!manifest) return null;
    const knowledge = await readJson(path.join(directory, 'knowledge.json'), null);
    return { manifest, knowledge };
  }

  /**
   * Write a new immutable version. The caller must pass the full file contents.
   * @param {{project: object, files: {path: string, content: string}[], diagnostics?: object[], knowledge?: object, kind?: string, label?: string, note?: string}} input
   */
  async create({ project, files = [], diagnostics = [], knowledge = null, kind = 'manual', label = '', note = '' }) {
    const limited = files.slice(0, MAX_BASELINE_FILES);
    const id = `${stamp()}-${crypto.randomBytes(3).toString('hex')}`;
    const directory = this.versionDirectory(project.id, id);
    const filesDirectory = path.join(directory, 'files');
    await fsp.mkdir(filesDirectory, { recursive: true });

    const manifestFiles = [];
    let totalBytes = 0;

    for (const file of limited) {
      const relativePath = String(file.path).replace(/\\/g, '/').replace(/^\/+/, '');
      if (!relativePath || relativePath.split('/').some((segment) => segment === '..' || segment === '')) continue;
      const content = String(file.content ?? '');
      const target = path.resolve(filesDirectory, ...relativePath.split('/'));
      if (target !== filesDirectory && !target.startsWith(`${filesDirectory}${path.sep}`)) continue;

      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.writeFile(target, content, 'utf8');
      totalBytes += Buffer.byteLength(content);
      manifestFiles.push({
        path: relativePath,
        hash: hashContent(content),
        size: Buffer.byteLength(content),
        language: languageForFile(relativePath),
      });
    }

    const manifest = {
      id,
      projectId: project.id,
      projectName: project.name,
      projectPath: project.path,
      kind,
      label: label || (kind === 'initial' ? 'Original baseline' : 'New baseline'),
      note: note || '',
      createdAt: new Date().toISOString(),
      immutable: true,
      fileCount: manifestFiles.length,
      totalBytes,
      files: manifestFiles,
      directories: [...new Set(manifestFiles.map((file) => path.posix.dirname(file.path)))].sort(),
      diagnostics: {
        total: diagnostics.length,
        error: diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length,
        warning: diagnostics.filter((diagnostic) => diagnostic.severity === 'warning').length,
        info: diagnostics.filter((diagnostic) => diagnostic.severity === 'info').length,
        items: diagnostics.slice(0, 500).map(compactDiagnostic),
      },
      knowledge: knowledge
        ? {
            stats: knowledge.stats,
            entryPoints: knowledge.entryPoints?.slice(0, 20) ?? [],
            database: {
              tables: (knowledge.database?.tables ?? []).slice(0, 60),
            },
            tests: (knowledge.tests ?? []).slice(0, 60),
            package: knowledge.package ?? null,
          }
        : null,
    };

    await writeJson(path.join(directory, 'manifest.json'), manifest);
    if (knowledge) await writeJson(path.join(directory, 'knowledge.json'), knowledge);

    const indexFile = path.join(this.projectDirectory(project.id), 'index.json');
    const index = (await readJson(indexFile, null)) ?? { projectId: project.id, versions: [] };
    // The first version is the original baseline and is never replaced.
    if (!index.originalVersionId) index.originalVersionId = id;
    index.versions = [
      {
        id,
        kind,
        label: manifest.label,
        note: manifest.note,
        createdAt: manifest.createdAt,
        fileCount: manifest.fileCount,
        totalBytes,
        diagnostics: {
          total: manifest.diagnostics.total,
          error: manifest.diagnostics.error,
          warning: manifest.diagnostics.warning,
        },
        knowledgeStats: manifest.knowledge?.stats ?? null,
        original: index.originalVersionId === id,
      },
      ...(index.versions ?? []).filter((version) => version.id !== id),
    ].slice(0, MAX_VERSIONS);
    await writeJson(indexFile, index);

    return { manifest, knowledge };
  }

  async readFile(projectId, versionId, relativePath) {
    const version = await this.get(projectId, versionId);
    if (!version) return null;
    const filesDirectory = path.resolve(this.versionDirectory(projectId, versionId), 'files');
    const target = path.resolve(filesDirectory, ...String(relativePath).replace(/\\/g, '/').split('/'));
    if (target !== filesDirectory && !target.startsWith(`${filesDirectory}${path.sep}`)) return null;
    try {
      return await fsp.readFile(target, 'utf8');
    } catch {
      return null;
    }
  }

  async readWorking(projectId) {
    return (await readJson(path.join(this.projectDirectory(projectId), 'working.json'), null)) ?? {
      files: [],
      diagnostics: [],
      savedAt: null,
    };
  }

  /**
   * The latest known version: file hashes and diagnostics from the last completed analysis.
   * This reference changes on every scan and is separate from the immutable baseline.
   */
  async saveWorking(projectId, files, diagnostics = []) {
    const payload = {
      savedAt: new Date().toISOString(),
      files: files.map((file) => ({ path: file.path, hash: file.hash, size: file.size ?? 0 })),
      diagnostics: diagnostics.slice(0, 500).map(compactDiagnostic),
    };
    await writeJson(path.join(this.projectDirectory(projectId), 'working.json'), payload);
    return payload;
  }

  async readChanges(projectId) {
    return await readJson(path.join(this.projectDirectory(projectId), 'changes.json'), null);
  }

  async saveChanges(projectId, changes) {
    await writeJson(path.join(this.projectDirectory(projectId), 'changes.json'), changes);
  }

  async ensure() {
    await fsp.mkdir(this.root, { recursive: true });
  }
}
