import { useEffect, useMemo, useState } from 'react';
import { Icon } from './Icons.jsx';
import { SeverityBadge, SourceTag, StatusBadge, Tag } from './Badge.jsx';
import { DiffView } from './DiffView.jsx';
import { buildDiff } from '../lib/diff.js';
import { confidenceLabel, duration, severityLabel } from '../lib/format.js';
import { api } from '../lib/api.js';

function shortText(value, max = 90) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function fixDetails(before, after) {
  const diff = buildDiff(before, after);
  const removed = diff.rows.filter((row) => row.type === 'removed');
  const added = diff.rows.filter((row) => row.type === 'added');
  return {
    line: removed[0]?.oldLine ?? added[0]?.newLine ?? null,
    removed: removed.length,
    added: added.length,
    before: shortText(removed[0]?.text),
    after: shortText(added[0]?.text),
  };
}

function FixSummary({ diagnostic, before, after }) {
  if (!diagnostic.fixAvailable) {
    return (
      <div className="fix-summary fix-summary-none">
        <div className="fix-summary-head">
          <Icon name="info" size={14} />
          <strong>The fix</strong>
          <Tag tone="neutral">No automatic fix</Tag>
        </div>
        <p>
          SmartDebug found no safe automatic change for this finding. Change the code by hand, or
          run local AI review. The code context below shows the file as it is now.
        </p>
      </div>
    );
  }

  const fix = fixDetails(before, after);
  let action;
  if (fix.before && fix.after) {
    action = (
      <>
        Replace <code>{fix.before}</code> with <code>{fix.after}</code>
      </>
    );
  } else if (fix.after) {
    action = (
      <>
        Add <code>{fix.after}</code>
      </>
    );
  } else if (fix.before) {
    action = (
      <>
        Remove <code>{fix.before}</code>
      </>
    );
  } else {
    action = 'Review the diff below and apply the correction';
  }

  return (
    <div className="fix-summary">
      <div className="fix-summary-head">
        <Icon name="wand" size={14} />
        <strong>The fix</strong>
        <Tag tone="teal">Automatic fix ready</Tag>
      </div>
      <p>
        {action}
        {fix.line ? ` at line ${fix.line}` : ''}. Lines changed: +{fix.added} / −{fix.removed}.
      </p>
      <p className="muted small">
        Press "Apply fix" to write this change after you approve it. SmartDebug backs up the file
        first.
      </p>
    </div>
  );
}

function CodeBlock({ code, startLine = 1, tone = 'neutral' }) {
  const lines = String(code ?? '').split('\n');
  return (
    <div className={`code-block code-${tone}`}>
      <div className="code-lines">
        {lines.map((line, index) => (
          <div key={index} className="code-line">
            <span className="code-gutter">{startLine + index}</span>
            <span className="code-text">{line || ' '}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function IssueDetail({
  project,
  diagnostic,
  onApply,
  onReject,
  onRevert,
  onVerify,
  busy,
  verification,
}) {
  const [tab, setTab] = useState('diff');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setTab(diagnostic.fixAvailable ? 'diff' : 'before');
    setCopied(false);
  }, [diagnostic.id, diagnostic.fixAvailable]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  const verifyState = verification?.id === diagnostic.id ? verification : null;
  const running = verifyState?.running;

  const copy = async () => {
    const text = diagnostic.correctedContent ?? diagnostic.originalContent ?? diagnostic.originalCode ?? '';
    try {
      if (window.smartdebug?.clipboard?.writeText) {
        await window.smartdebug.clipboard.writeText(text);
      } else {
        await navigator.clipboard.writeText(text);
      }
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const before = diagnostic.originalContent ?? diagnostic.originalCode ?? '';
  const after = diagnostic.correctedContent ?? '';
  const beforeStart = diagnostic.originalContent ? 1 : diagnostic.originalStartLine ?? 1;
  const afterStart = diagnostic.originalContent ? 1 : diagnostic.correctedStartLine ?? 1;

  const canApply = diagnostic.fixAvailable && diagnostic.status === 'proposed';
  const canRevert = diagnostic.status === 'applied' && diagnostic.backupPath;

  const tabs = useMemo(() => {
    const list = [{ id: 'before', label: 'Current code' }];
    if (diagnostic.fixAvailable) {
      list.unshift({ id: 'diff', label: 'Diff' });
      list.push({ id: 'after', label: 'Corrected code' });
    }
    return list;
  }, [diagnostic.fixAvailable]);

  return (
    <div className="issue-detail">
      <header className="detail-header">
        <div className="detail-title-row">
          <SeverityBadge severity={diagnostic.severity} />
          {diagnostic.status !== 'proposed' ? <StatusBadge status={diagnostic.status} /> : null}
          <span className="detail-confidence">Confidence: {confidenceLabel(diagnostic.confidence)}</span>
        </div>
        <h2>{diagnostic.description}</h2>
        <div className="detail-meta">
          <span className="mono detail-file">{diagnostic.relativeFile}:{diagnostic.line}:{diagnostic.column}</span>
          <SourceTag source={diagnostic.source} />
          <Tag tone="neutral">{diagnostic.language}</Tag>
          <Tag tone="neutral">{diagnostic.errorType}</Tag>
          {diagnostic.ruleId ? <Tag tone="neutral"><span className="mono">{diagnostic.ruleId}</span></Tag> : null}
        </div>
      </header>

      <section className="detail-section">
        <h3>Why this matters</h3>
        <p className="detail-explanation">{diagnostic.explanation || 'No explanation was provided for this finding.'}</p>
        {diagnostic.aiMeta ? (
          <p className="muted small">
            Reviewed locally by <strong>{diagnostic.aiMeta.model}</strong> in {duration(diagnostic.aiMeta.durationMs)}.
          </p>
        ) : null}
      </section>

      {diagnostic.baseline ? (
        <section className="detail-section baseline-detail">
          <div className="detail-section-heading">
            <h3>Baseline context</h3>
            <Tag tone={diagnostic.baseline.origin === 'introduced' ? 'violet' : 'neutral'}>
              {diagnostic.baseline.origin === 'introduced'
                ? 'Introduced after the baseline'
                : 'Already in the baseline'}
            </Tag>
          </div>

          <div className="detail-meta baseline-detail-meta">
            <span className="muted small">
              Changed lines: +{diagnostic.baseline.changedLines?.added?.length ?? 0} /{' '}
              -{diagnostic.baseline.changedLines?.removed?.length ?? 0}
            </span>
            {diagnostic.baseline.baselineVersion ? (
              <span className="mono small">{diagnostic.baseline.baselineVersion}</span>
            ) : null}
          </div>

          <p className="detail-explanation"><strong>Likely cause:</strong> {diagnostic.baseline.likelyCause}</p>

          <p className="detail-explanation">
            <strong>The actual fix:</strong>{' '}
            {diagnostic.fixAvailable || diagnostic.baseline.suggestedCode
              ? 'a mechanical correction is available. Review it under "The fix" below before you apply it.'
              : 'SmartDebug has no safe mechanical correction for this finding. Correct the code by hand.'}
          </p>

          {diagnostic.baseline.originalCode ? (
            <>
              <h3 className="baseline-detail-label">Original code (baseline)</h3>
              <CodeBlock
                code={diagnostic.baseline.originalCode}
                startLine={Math.max(1, diagnostic.line - 4)}
              />
            </>
          ) : null}

          {diagnostic.baseline.relatedFiles?.length ? (
            <div className="baseline-related">
              <span className="muted small">Related files:</span>
              {diagnostic.baseline.relatedFiles.map((file) => (
                <Tag key={file} tone="neutral"><span className="mono">{file}</span></Tag>
              ))}
            </div>
          ) : null}

          <p className="muted small">
            The original baseline is immutable. Create a new baseline only after you approve the
            current code as the new reference.
          </p>
        </section>
      ) : null}

      {diagnostic.stackTrace ? (
        <section className="detail-section">
          <h3>Stack trace</h3>
          <pre className="stack-trace">{diagnostic.stackTrace}</pre>
        </section>
      ) : null}

      <section className="detail-section">
        <div className="detail-section-heading">
          <h3>{diagnostic.fixAvailable ? 'Proposed correction' : 'Code context'}</h3>
          <div className="tab-row">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`tab ${tab === item.id ? 'active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <FixSummary diagnostic={diagnostic} before={before} after={after} />

        {tab === 'diff' && diagnostic.fixAvailable ? (
          <DiffView before={before} after={after} />
        ) : null}
        {tab === 'before' ? <CodeBlock code={before} startLine={beforeStart} /> : null}
        {tab === 'after' && diagnostic.fixAvailable ? <CodeBlock code={after} startLine={afterStart} tone="after" /> : null}

      </section>

      <section className="detail-section">
        <h3>How to verify</h3>
        <p className="detail-explanation">{diagnostic.verification}</p>

        <div className="verify-row">
          <button type="button" className="button secondary small" onClick={() => onVerify(diagnostic.id)} disabled={running || busy}>
            {running ? <span className="spinner" /> : <Icon name="play" size={13} />}
            {running ? 'Running…' : 'Run verification'}
          </button>
          <span className="muted small">
            {project?.settings?.verificationCommand
              ? <span className="mono">{project.settings.verificationCommand}</span>
              : 'No verification command configured. Add one in Settings.'}
          </span>
        </div>

        {verifyState?.result ? (
          <div className={`verify-result ${verifyState.result.passed ? 'pass' : 'fail'}`}>
            <div className="verify-result-head">
              <strong>
                <Icon name={verifyState.result.passed ? 'check' : 'x'} size={14} />
                {verifyState.result.passed ? 'Verification passed' : verifyState.result.timedOut ? 'Verification timed out' : 'Verification failed'}
              </strong>
              <span className="mono">exit {verifyState.result.exitCode ?? '—'} · {duration(verifyState.result.durationMs)}</span>
            </div>
            {verifyState.result.stdout || verifyState.result.stderr ? (
              <pre className="verify-output">{`${verifyState.result.stdout ?? ''}${verifyState.result.stderr ?? ''}`.trim().slice(0, 4000)}</pre>
            ) : null}
            <p className="muted small">
              {diagnostic.status === 'applied'
                ? 'This check ran on the corrected code that is on disk.'
                : 'This check ran on the current file on disk. The proposed fix is not applied, so this result does not test the fix.'}
            </p>
          </div>
        ) : null}
      </section>

      {diagnostic.backupPath ? (
        <section className="detail-section backup-section">
          <div>
            <h3>Backup created</h3>
            <p className="mono small backup-path">{diagnostic.backupPath}</p>
          </div>
          <button type="button" className="button ghost small" onClick={() => api.app.openBackups()}>
            <Icon name="folder" size={13} />
            Backups folder
          </button>
        </section>
      ) : null}

      <footer className="detail-actions">
        <button type="button" className="button ghost" onClick={copy} disabled={!diagnostic.fixAvailable && !diagnostic.originalCode}>
          <Icon name={copied ? 'check' : 'copy'} size={14} />
          {copied ? 'Copied' : 'Copy corrected code'}
        </button>

        <div className="detail-actions-right">
          {diagnostic.status === 'proposed' ? (
            <button type="button" className="button ghost" onClick={() => onReject(diagnostic)} disabled={busy}>
              <Icon name="x" size={14} />
              Reject
            </button>
          ) : null}

          {canRevert ? (
            <button type="button" className="button secondary" onClick={() => onRevert(diagnostic)} disabled={busy}>
              <Icon name="undo" size={14} />
              Revert from backup
            </button>
          ) : null}

          {canApply ? (
            <button type="button" className="button primary" onClick={() => onApply(diagnostic)} disabled={busy}>
              {busy ? <span className="spinner" /> : <Icon name="check" size={14} />}
              Apply fix
            </button>
          ) : null}

          {diagnostic.status === 'applied' ? (
            <span className="applied-chip"><Icon name="check" size={13} /> Applied to disk</span>
          ) : null}
          {diagnostic.status === 'rejected' ? <span className="muted small">Suggestion rejected</span> : null}
          {diagnostic.status === 'reverted' ? <span className="muted small">Backup restored</span> : null}
        </div>
      </footer>
    </div>
  );
}
