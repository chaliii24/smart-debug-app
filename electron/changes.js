/**
 * Change analysis.
 *
 * Compares the current project with the last known "working" state and with the original
 * baseline. A difference from the baseline is not an error by itself: only diagnostics
 * that did not exist in the baseline are marked as introduced.
 */
import { diffLines } from 'diff';
import { normalizeForCompare } from './project-files.js';

const MAX_CHANGED_LINES = 200;
const MAX_FILES = 500;

function normalizePath(value) {
  return String(value ?? '').replace(/\\/g, '/');
}

function lineNumbersOf(text) {
  return String(text ?? '').split('\n').length;
}

/** Return the line numbers that were added and removed, plus the first changed hunk. */
export function lineChanges(before, after) {
  const added = [];
  const removed = [];
  const parts = diffLines(String(before ?? ''), String(after ?? ''));
  let oldLine = 1;
  let newLine = 1;
  let firstChange = null;

  for (const part of parts) {
    const count = part.count ?? part.value.split('\n').length;
    if (part.added) {
      for (let index = 0; index < count && added.length < MAX_CHANGED_LINES; index += 1) {
        added.push(newLine + index);
      }
      if (!firstChange) firstChange = { type: 'added', line: newLine, lines: count };
      newLine += count;
    } else if (part.removed) {
      for (let index = 0; index < count && removed.length < MAX_CHANGED_LINES; index += 1) {
        removed.push(oldLine + index);
      }
      if (!firstChange) firstChange = { type: 'removed', line: oldLine, lines: count };
      oldLine += count;
    } else {
      oldLine += count;
      newLine += count;
    }
  }

  return { added, removed, firstChange };
}

/**
 * The first changed lines with their text, so the UI can show what was removed or added
 * (for example a line a teacher deleted). Limited to keep the stored payload small.
 */
export function linePreview(before, after, limit = 6) {
  const parts = diffLines(String(before ?? ''), String(after ?? ''));
  const removed = [];
  const added = [];
  let oldLine = 1;
  let newLine = 1;

  for (const part of parts) {
    const lines = String(part.value ?? '').split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    const count = part.count ?? lines.length;
    if (part.added) {
      for (let index = 0; index < lines.length && added.length < limit; index += 1) {
        added.push({ line: newLine + index, text: lines[index].slice(0, 240) });
      }
      newLine += count;
    } else if (part.removed) {
      for (let index = 0; index < lines.length && removed.length < limit; index += 1) {
        removed.push({ line: oldLine + index, text: lines[index].slice(0, 240) });
      }
      oldLine += count;
    } else {
      oldLine += count;
      newLine += count;
    }
  }

  return { removed, added };
}

/** Lines around a line number, for the report. */
export function contextLines(content, line, radius = 4) {
  if (!content) return '';
  const lines = String(content).split('\n');
  const safe = Math.min(Math.max(1, Number(line) || 1), lines.length);
  return lines.slice(Math.max(0, safe - radius - 1), Math.min(lines.length, safe + radius)).join('\n');
}

/**
 * Compare current files with the working state and with the baseline manifest.
 * @param {{baselineFiles: object[], workingFiles: object[], currentFiles: {path: string, hash: string}[], readContent?: (file: {path: string, content?: string}) => Promise<string>}} input
 */
export async function compareFiles({ baselineFiles = [], workingFiles = [], currentFiles = [], readContent = null }) {
  const baseline = new Map(baselineFiles.map((file) => [normalizePath(file.path), file]));
  const working = new Map(workingFiles.map((file) => [normalizePath(file.path), file]));
  const current = new Map(currentFiles.map((file) => [normalizePath(file.path), file]));

  const files = [];
  const counts = { added: 0, modified: 0, deleted: 0, unchanged: 0 };
  const baselineCounts = { added: 0, modified: 0, deleted: 0, unchanged: 0 };
  const changedFiles = [];
  const firstHunks = [];

  for (const [filePath, entry] of current) {
    const previous = working.get(filePath);
    const base = baseline.get(filePath);
    const status = !previous ? 'added' : previous.hash === entry.hash ? 'unchanged' : 'modified';
    const baselineStatus = !base ? 'added' : base.hash === entry.hash ? 'unchanged' : 'modified';
    counts[status] += 1;
    baselineCounts[baselineStatus] += 1;

    if (status === 'unchanged' && baselineStatus === 'unchanged') continue;
    if (files.length >= MAX_FILES) continue;

    const summary = {
      path: filePath,
      status,
      baselineStatus,
      hash: entry.hash,
      previousHash: previous?.hash ?? null,
      baselineHash: base?.hash ?? null,
      addedLines: [],
      removedLines: [],
      linesAdded: 0,
      linesRemoved: 0,
    };

    if (baselineStatus === 'modified' && readContent) {
      const before = base && base.path ? await readContent({ path: filePath, source: 'baseline' }) : null;
      const after = await readContent({ path: filePath, source: 'current' });
      if (typeof before === 'string' && typeof after === 'string') {
        const change = lineChanges(before, after);
        summary.addedLines = change.added;
        summary.removedLines = change.removed;
        summary.linesAdded = change.added.length;
        summary.linesRemoved = change.removed.length;
        summary.totalLinesBefore = lineNumbersOf(before);
        summary.totalLinesAfter = lineNumbersOf(after);
        summary.preview = linePreview(before, after);
        if (change.firstChange && firstHunks.length < 20) {
          firstHunks.push({ path: filePath, ...change.firstChange });
        }
      }
    }

    files.push(summary);
  }

  for (const [filePath, entry] of working) {
    if (current.has(filePath)) continue;
    counts.deleted += 1;
    if (baseline.has(filePath)) baselineCounts.deleted += 1;
    if (files.length < MAX_FILES) {
      files.push({
        path: filePath,
        status: 'deleted',
        baselineStatus: baseline.has(filePath) ? 'deleted' : 'added',
        hash: null,
        previousHash: entry.hash,
        baselineHash: baseline.get(filePath)?.hash ?? null,
        addedLines: [],
        removedLines: [],
        linesAdded: 0,
        linesRemoved: 0,
      });
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    summary: {
      added: counts.added,
      modified: counts.modified,
      deleted: counts.deleted,
      unchanged: counts.unchanged,
      changed: counts.added + counts.modified + counts.deleted,
      comparedFiles: current.size,
      baselineAdded: baselineCounts.added,
      baselineModified: baselineCounts.modified,
      baselineDeleted: baselineCounts.deleted,
    },
    files,
    hunks: firstHunks,
  };
}

function diagnosticKey(diagnostic) {
  return [
    normalizeForCompare(diagnostic.relativeFile ?? diagnostic.file ?? ''),
    diagnostic.ruleId ?? diagnostic.errorType ?? '',
    String(diagnostic.description ?? '').trim().toLowerCase().slice(0, 160),
  ].join('|');
}

/**
 * Mark every diagnostic as pre-existing or introduced and find fixed diagnostics and
 * possible regressions (files that had no errors in the baseline).
 */
export function classifyDiagnostics(diagnostics = [], baselineDiagnostics = [], previousDiagnostics = null) {
  const baselineKeys = new Set(baselineDiagnostics.map(diagnosticKey));
  const previousKeys = Array.isArray(previousDiagnostics)
    ? new Set(previousDiagnostics.map(diagnosticKey))
    : null;
  const currentKeys = new Set();
  const baselineErrorFiles = new Set(
    baselineDiagnostics
      .filter((diagnostic) => diagnostic.severity === 'error')
      .map((diagnostic) => normalizeForCompare(diagnostic.relativeFile ?? diagnostic.file ?? ''))
  );

  let introduced = 0;
  let preExisting = 0;
  let introducedErrors = 0;
  let newSincePrevious = 0;
  const regressions = [];

  for (const diagnostic of diagnostics) {
    currentKeys.add(diagnosticKey(diagnostic));
    const key = diagnosticKey(diagnostic);
    const origin = baselineKeys.has(key) ? 'baseline' : 'introduced';
    diagnostic.origin = origin;
    // The second reference: was this finding already known at the last completed analysis?
    diagnostic.newSincePrevious = previousKeys ? !previousKeys.has(key) : origin === 'introduced';
    if (diagnostic.newSincePrevious) newSincePrevious += 1;
    if (origin === 'introduced') {
      introduced += 1;
      if (diagnostic.severity === 'error') {
        introducedErrors += 1;
        const file = normalizeForCompare(diagnostic.relativeFile ?? diagnostic.file ?? '');
        if (!baselineErrorFiles.has(file)) {
          regressions.push({
            file: diagnostic.relativeFile ?? diagnostic.file,
            description: diagnostic.description,
            line: diagnostic.line,
            fixAvailable: Boolean(diagnostic.fixAvailable),
          });
        }
      }
    } else {
      preExisting += 1;
    }
  }

  const fixed = baselineDiagnostics
    .filter((diagnostic) => !currentKeys.has(diagnosticKey(diagnostic)))
    .map((diagnostic) => ({
      file: diagnostic.relativeFile ?? diagnostic.file,
      description: diagnostic.description,
      severity: diagnostic.severity,
      line: diagnostic.line,
    }));

  return {
    introduced,
    preExisting,
    introducedErrors,
    newSincePrevious,
    hasPreviousReference: previousKeys !== null,
    fixedCount: fixed.length,
    fixed: fixed.slice(0, 50),
    regressions: regressions.slice(0, 30),
  };
}
