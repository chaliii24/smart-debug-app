/**
 * Local diagnostic report storage for the background agent.
 *
 * Reports are plain JSON files written next to the SmartDebug state under
 * %APPDATA%/SmartDebug/reports. Writes are atomic and old reports are pruned so the
 * folder cannot grow without bound.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const MAX_REPORTS = 100;
export const MAX_DIAGNOSTICS_PER_REPORT = 200;

function stamp(value) {
  return String(value).replace(/[:.]/g, '-');
}

function compactDiagnostic(diagnostic) {
  return {
    id: diagnostic.id,
    relativeFile: diagnostic.relativeFile ?? diagnostic.file,
    severity: diagnostic.severity,
    ruleId: diagnostic.ruleId ?? null,
    errorType: diagnostic.errorType ?? null,
    description: diagnostic.description,
    line: diagnostic.line ?? 1,
    column: diagnostic.column ?? 1,
    origin: diagnostic.origin ?? null,
    fixAvailable: Boolean(diagnostic.fixAvailable),
  };
}

/**
 * Build a serialisable report from an analysis payload.
 * @param {{project: object, trigger: string, summary: object, diagnostics: object[], scannedAt?: string}} input
 */
export function buildReport({ project, trigger, summary, diagnostics = [], scannedAt, changes = null }) {
  const createdAt = new Date().toISOString();
  const kept = diagnostics.slice(0, MAX_DIAGNOSTICS_PER_REPORT).map(compactDiagnostic);
  const files = [...new Set(kept.map((diagnostic) => diagnostic.relativeFile))];
  const changeSummary = changes?.summary
    ? {
        added: changes.summary.added ?? 0,
        modified: changes.summary.modified ?? 0,
        deleted: changes.summary.deleted ?? 0,
        changed: changes.summary.changed ?? 0,
      }
    : null;

  return {
    id: crypto.randomUUID(),
    createdAt,
    scannedAt: scannedAt ?? createdAt,
    trigger,
    project: {
      id: project.id,
      name: project.name,
      path: project.path,
    },
    summary: {
      total: summary?.total ?? kept.length,
      error: summary?.error ?? kept.filter((d) => d.severity === 'error').length,
      warning: summary?.warning ?? kept.filter((d) => d.severity === 'warning').length,
      info: summary?.info ?? kept.filter((d) => d.severity === 'info').length,
      fixable: summary?.fixable ?? kept.filter((d) => d.fixAvailable).length,
      files: summary?.files ?? files.length,
    },
    files,
    baseline: changes?.baselineVersion
      ? { versionId: changes.baselineVersion, createdAt: changes.baselineCreatedAt ?? null }
      : null,
    changes: changeSummary
      ? {
          ...changeSummary,
          introduced: changes.diagnostics?.introduced ?? 0,
          preExisting: changes.diagnostics?.preExisting ?? 0,
          introducedErrors: changes.diagnostics?.introducedErrors ?? 0,
          newSincePrevious: changes.diagnostics?.newSincePrevious ?? 0,
          fixed: changes.diagnostics?.fixedCount ?? 0,
          regressions: changes.diagnostics?.regressions?.length ?? 0,
        }
      : null,
    diagnostics: kept,
  };
}

export class ReportStore {
  constructor(directory) {
    this.directory = directory;
  }

  async ensure() {
    await fsp.mkdir(this.directory, { recursive: true });
  }

  async save(report) {
    await this.ensure();
    const name = `${stamp(report.createdAt)}-${report.id.slice(0, 8)}.json`;
    const target = path.join(this.directory, name);
    const temp = `${target}.tmp`;
    await fsp.writeFile(temp, JSON.stringify(report, null, 2), 'utf8');
    await fsp.rename(temp, target);
    await this.prune();
    return target;
  }

  async files() {
    try {
      const entries = await fsp.readdir(this.directory, { withFileTypes: true });
      return entries
        .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
        .map((entry) => entry.name)
        .sort()
        .reverse();
    } catch {
      return [];
    }
  }

  async list(limit = 50) {
    const names = (await this.files()).slice(0, limit);
    const reports = [];
    for (const name of names) {
      try {
        const parsed = JSON.parse(await fsp.readFile(path.join(this.directory, name), 'utf8'));
        reports.push({
          id: parsed.id,
          createdAt: parsed.createdAt,
          scannedAt: parsed.scannedAt,
          trigger: parsed.trigger,
          project: parsed.project,
          summary: parsed.summary,
          files: parsed.files ?? [],
          diagnosticCount: parsed.diagnostics?.length ?? 0,
        });
      } catch {
        /* skip a damaged report */
      }
    }
    return reports;
  }

  async latest() {
    const [first] = await this.list(1);
    if (!first) return null;
    return this.get(first.id);
  }

  async get(id) {
    if (!id) return null;
    const names = await this.files();
    for (const name of names) {
      if (!name.includes(String(id).slice(0, 8))) continue;
      try {
        return JSON.parse(await fsp.readFile(path.join(this.directory, name), 'utf8'));
      } catch {
        return null;
      }
    }
    return null;
  }

  async prune() {
    const names = await this.files();
    if (names.length <= MAX_REPORTS) return;
    for (const name of names.slice(MAX_REPORTS)) {
      await fsp.rm(path.join(this.directory, name), { force: true }).catch(() => {});
    }
  }
}
