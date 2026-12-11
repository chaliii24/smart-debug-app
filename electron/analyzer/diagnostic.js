import crypto from 'node:crypto';
import { fileLabel, languageForFile } from '../../shared/constants.js';

export function makeDiagnosticId(parts) {
  return crypto
    .createHash('sha1')
    .update(JSON.stringify(parts))
    .digest('hex')
    .slice(0, 18);
}

export function extractSnippet(content, line, radius = 3) {
  if (!content) return { code: '', startLine: 1, endLine: 1 };
  const lines = content.split('\n');
  const safeLine = Math.min(Math.max(1, Number(line) || 1), lines.length);
  const startLine = Math.max(1, safeLine - radius);
  const endLine = Math.min(lines.length, safeLine + radius);
  return {
    code: lines.slice(startLine - 1, endLine).join('\n'),
    startLine,
    endLine,
  };
}

export function applyTextEdit(content, start, end, text) {
  return content.slice(0, start) + text + content.slice(end);
}

export function lineFromOffset(content, offset) {
  const safeOffset = Math.min(Math.max(0, offset), content.length);
  return content.slice(0, safeOffset).split('\n').length;
}

export function createDiagnostic({
  project,
  file,
  source = 'static',
  errorType,
  severity = 'warning',
  ruleId = null,
  description,
  line = 1,
  column = 1,
  endLine = null,
  endColumn = null,
  originalContent,
  correctedContent = null,
  explanation = '',
  confidence = 0.7,
  verification = '',
  relatedId = null,
  stackTrace = null,
  aiMeta = null,
  snippetRadius = 3,
}) {
  const originalSnippet = extractSnippet(originalContent, line, snippetRadius);
  const correctedSnippet =
    typeof correctedContent === 'string'
      ? extractSnippet(correctedContent, line, snippetRadius)
      : null;

  const id = makeDiagnosticId({
    projectId: project.id,
    file,
    ruleId,
    errorType,
    line,
    column,
    description,
  });

  return {
    id,
    projectId: project.id,
    file,
    relativeFile: fileLabel(project.path, file),
    language: languageForFile(file),
    source,
    errorType,
    severity,
    ruleId,
    description,
    line,
    column,
    endLine,
    endColumn,
    originalContent,
    correctedContent,
    originalCode: originalSnippet.code,
    originalStartLine: originalSnippet.startLine,
    originalEndLine: originalSnippet.endLine,
    correctedCode: correctedSnippet?.code ?? null,
    correctedStartLine: correctedSnippet?.startLine ?? null,
    correctedEndLine: correctedSnippet?.endLine ?? null,
    explanation,
    confidence: Math.max(0, Math.min(1, confidence)),
    verification:
      verification ||
      'Apply the correction, re-scan the file, then run your project tests or build command.',
    fixAvailable:
      typeof correctedContent === 'string' && correctedContent !== originalContent,
    status: 'proposed',
    createdAt: new Date().toISOString(),
    appliedAt: null,
    backupPath: null,
    staticCheck: null,
    verificationResult: null,
    relatedId,
    stackTrace,
    aiMeta,
  };
}

export function summarizeDiagnostic(diagnostic) {
  return {
    id: diagnostic.id,
    projectId: diagnostic.projectId,
    file: diagnostic.file,
    relativeFile: diagnostic.relativeFile,
    language: diagnostic.language,
    source: diagnostic.source,
    errorType: diagnostic.errorType,
    severity: diagnostic.severity,
    ruleId: diagnostic.ruleId,
    description: diagnostic.description,
    line: diagnostic.line,
    column: diagnostic.column,
    confidence: diagnostic.confidence,
    origin: diagnostic.origin ?? null,
    baseline: diagnostic.baseline
      ? {
          origin: diagnostic.baseline.origin,
          changedLines: diagnostic.baseline.changedLines,
          relatedFiles: diagnostic.baseline.relatedFiles,
          baselineVersion: diagnostic.baseline.baselineVersion,
        }
      : null,
    fixAvailable: diagnostic.fixAvailable,
    status: diagnostic.status,
    createdAt: diagnostic.createdAt,
    appliedAt: diagnostic.appliedAt,
    backupPath: diagnostic.backupPath,
    staticCheck: diagnostic.staticCheck,
    verificationResult: diagnostic.verificationResult
      ? {
          passed: diagnostic.verificationResult.passed,
          exitCode: diagnostic.verificationResult.exitCode,
          command: diagnostic.verificationResult.command,
          ranAt: diagnostic.verificationResult.ranAt,
        }
      : null,
    aiModel: diagnostic.aiMeta?.model ?? null,
  };
}
