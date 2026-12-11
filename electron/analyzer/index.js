/**
 * Analysis orchestrator: reads a file, runs the right analyzers, normalises the
 * results into diagnostics and reports progress for large projects.
 */
import {
  fileLabel,
  isSupportedFile,
  languageForFile,
} from '../../shared/constants.js';
import {
  applyTextEdit,
  createDiagnostic,
  summarizeDiagnostic,
} from './diagnostic.js';
import { runRuleEngine } from './rule-engine.js';
import { lintFile } from './eslint-runner.js';
import { analyzeHtml } from './html-analyzer.js';
import { analyzeCss } from './css-analyzer.js';
import { hashContent, readSourceFile, walkProject } from '../project-files.js';

const JS_EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx']);
const HTML_EXTENSIONS = new Set(['.html', '.htm']);

function extensionOf(filePath) {
  const match = /\.[^./\\]+$/.exec(String(filePath));
  return match ? match[0].toLowerCase() : '';
}

function clampRange(content, range) {
  if (!Array.isArray(range) || range.length !== 2) return null;
  const start = Math.max(0, Math.min(Number(range[0]) || 0, content.length));
  const end = Math.max(start, Math.min(Number(range[1]) || start, content.length));
  return [start, end];
}

function correctedFor(content, fix) {
  if (!fix || typeof fix.text !== 'string') return null;
  const range = clampRange(content, fix.range);
  if (!range) return null;
  const next = applyTextEdit(content, range[0], range[1], fix.text);
  return next === content ? null : next;
}

function buildDiagnostic({ project, file, content, issue, source }) {
  const correctedContent = correctedFor(content, issue.fix);
  const diagnostic = createDiagnostic({
    project,
    file,
    source,
    errorType: issue.errorType,
    severity: issue.severity,
    ruleId: issue.ruleId,
    description: issue.description,
    line: issue.line,
    column: issue.column,
    endLine: issue.endLine ?? null,
    endColumn: issue.endColumn ?? null,
    originalContent: content,
    correctedContent,
    explanation: issue.explanation,
    confidence: issue.confidence,
    verification: issue.verification,
    stackTrace: issue.stackTrace ?? null,
    aiMeta: issue.aiMeta ?? null,
  });

  diagnostic.originalHash = hashContent(content);
  if (!diagnostic.fixAvailable) {
    // Full file bodies are only kept when a fix can be applied.
    diagnostic.originalContent = null;
  }
  return diagnostic;
}

function dedupe(issues) {
  const seen = new Set();
  const output = [];
  for (const issue of issues) {
    const key = [
      issue.file,
      issue.line,
      issue.column,
      issue.ruleId ?? '',
      issue.errorType,
      issue.description.slice(0, 80).toLowerCase(),
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(issue);
  }
  return output;
}

/**
 * Analyze one file. Never throws for user content: read/parse failures are returned
 * as a diagnostic or a skipped result.
 */
export async function analyzeFile(project, filePath, { fallbackRules = false } = {}) {
  const extension = extensionOf(filePath);
  if (!isSupportedFile(filePath)) {
    return { diagnostics: [], skipped: true, reason: 'unsupported' };
  }

  let content;
  try {
    content = await readSourceFile(filePath);
  } catch (error) {
    return {
      diagnostics: [],
      skipped: true,
      reason: error instanceof Error ? error.message : String(error),
    };
  }

  const issues = [];
  let eslintError = null;
  let eslintAvailable = null;

  if (JS_EXTENSIONS.has(extension)) {
    const lint = lintFile({ content, file: filePath, projectRoot: project.path });
    eslintAvailable = lint.ok;
    if (lint.ok) {
      issues.push(
        ...lint.messages.map((message) => ({
          ...message,
          errorType: message.ruleId ? 'ESLint' : 'Syntax',
        }))
      );
    } else {
      eslintError = lint.error;
    }

    issues.push(
      ...runRuleEngine({
        content,
        file: filePath,
        fallback: fallbackRules || !lint.ok,
      })
    );
  } else if (HTML_EXTENSIONS.has(extension)) {
    issues.push(...analyzeHtml({ content, file: filePath }));
  } else if (extension === '.css') {
    issues.push(...analyzeCss({ content, file: filePath }));
  }

  const diagnostics = dedupe(
    issues.map((issue) => buildDiagnostic({ project, file: filePath, content, issue, source: 'static' }))
  );

  return {
    diagnostics,
    skipped: false,
    file: filePath,
    relativeFile: fileLabel(project.path, filePath),
    language: languageForFile(filePath),
    eslintAvailable,
    eslintError,
    contentHash: hashContent(content),
    size: content.length,
  };
}

/**
 * Analyze every supported file in a project.
 * @param {object} project
 * @param {{onProgress?: (payload: object) => void, limit?: number}} options
 */
export async function analyzeProject(project, { onProgress, limit = 1500 } = {}) {
  const startedAt = Date.now();
  const files = await walkProject(project.path, { limit });
  const diagnostics = [];
  const failures = [];
  let skipped = 0;
  let eslintFailures = 0;
  const languageCounts = {};

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    let result;
    try {
      result = await analyzeFile(project, file);
    } catch (error) {
      failures.push({
        file: fileLabel(project.path, file),
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    if (result.skipped) {
      skipped += 1;
    } else {
      diagnostics.push(...result.diagnostics);
      languageCounts[result.language] = (languageCounts[result.language] ?? 0) + 1;
      if (result.eslintAvailable === false) eslintFailures += 1;
    }

    if (onProgress && (index % 5 === 0 || index === files.length - 1)) {
      onProgress({
        phase: 'analyzing',
        current: index + 1,
        total: files.length,
        relativeFile: fileLabel(project.path, file),
        issueCount: diagnostics.length,
      });
    }
  }

  diagnostics.sort((a, b) => {
    const severityRank = { error: 0, warning: 1, info: 2 };
    return (
      (severityRank[a.severity] ?? 3) - (severityRank[b.severity] ?? 3) ||
      a.relativeFile.localeCompare(b.relativeFile) ||
      a.line - b.line
    );
  });

  const summary = summarizeAnalysis(diagnostics);

  return {
    diagnostics,
    summary: {
      ...summary,
      filesScanned: files.length - skipped,
      filesSkipped: skipped,
      eslintFailures,
      languageCounts,
      durationMs: Date.now() - startedAt,
      limit,
      truncated: files.length >= limit,
    },
    failures,
    scannedAt: new Date().toISOString(),
  };
}

export function summarizeAnalysis(diagnostics) {
  const summary = {
    total: diagnostics.length,
    error: 0,
    warning: 0,
    info: 0,
    fixable: 0,
    files: 0,
    bySource: {},
    byLanguage: {},
  };

  const files = new Set();
  for (const diagnostic of diagnostics) {
    summary[diagnostic.severity] = (summary[diagnostic.severity] ?? 0) + 1;
    if (diagnostic.fixAvailable) summary.fixable += 1;
    summary.bySource[diagnostic.source] = (summary.bySource[diagnostic.source] ?? 0) + 1;
    summary.byLanguage[diagnostic.language] = (summary.byLanguage[diagnostic.language] ?? 0) + 1;
    files.add(diagnostic.file);
  }
  summary.files = files.size;
  return summary;
}

export { summarizeDiagnostic, fileLabel };
