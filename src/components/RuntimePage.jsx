import { useMemo } from 'react';
import { Icon } from './Icons.jsx';
import { SeverityBadge, SourceTag, StatusBadge } from './Badge.jsx';
import { IssueDetail } from './IssueDetail.jsx';
import { timeAgo } from '../lib/format.js';

export function RuntimePage({
  project,
  analysis,
  text,
  onTextChange,
  onIngest,
  ingesting,
  ingestResult,
  selected,
  selectedId,
  onSelect,
  onApply,
  onReject,
  onRevert,
  onVerify,
  actionBusy,
  verification,
}) {
  const runtimeDiagnostics = useMemo(
    () => (analysis?.diagnostics ?? []).filter((diagnostic) => diagnostic.source === 'runtime'),
    [analysis]
  );

  const sample = useMemo(() => {
    const file = runtimeDiagnostics[0]?.file;
    const relative = file ? file.replace(/\\/g, '\\\\') : 'C:\\\\dev\\\\my-app\\\\src\\\\App.jsx';
    return `Uncaught TypeError: Cannot read properties of undefined (reading 'map')
    at StudentList (${relative}:42:18)
    at renderWithHooks (http://localhost:5173/node_modules/react-dom/client.js:1:1)`;
  }, [runtimeDiagnostics]);

  return (
    <div className="page runtime-page">
      <section className="panel runtime-input-panel">
        <div className="panel-heading">
          <div>
            <h2>Capture a runtime error</h2>
            <p className="muted small">
              Paste the console or terminal output. Stack frames are mapped back to files in this project. Nothing leaves your machine.
            </p>
          </div>
          <span className="runtime-privacy">
            <Icon name="shield" size={13} />
            Local parsing
          </span>
        </div>

        <textarea
          className="textarea mono"
          value={text}
          onChange={(event) => onTextChange(event.target.value)}
          placeholder={`Paste a stack trace, for example:\n\nUncaught TypeError: Cannot read properties of undefined (reading 'map')\n    at StudentList (C:\\dev\\my-app\\src\\App.jsx:42:18)`}
          rows={7}
          spellCheck={false}
        />

        <div className="runtime-actions">
          <button type="button" className="button ghost small" onClick={() => onTextChange(sample)}>
            <Icon name="code" size={13} />
            Insert example
          </button>
          <div className="runtime-actions-right">
            {text ? (
              <button type="button" className="button ghost small" onClick={() => onTextChange('')}>
                Clear
              </button>
            ) : null}
            <button type="button" className="button primary" onClick={onIngest} disabled={ingesting || !text.trim()}>
              {ingesting ? <span className="spinner" /> : <Icon name="activity" size={14} />}
              {ingesting ? 'Parsing…' : 'Analyse stack trace'}
            </button>
          </div>
        </div>

        {ingestResult ? (
          <div className={`runtime-result ${ingestResult.errors > 0 ? 'found' : 'none'}`}>
            <Icon name={ingestResult.errors > 0 ? 'alertCircle' : 'info'} size={15} />
            <div>
              <strong>
                {ingestResult.errors > 0
                  ? `${ingestResult.errors} runtime error${ingestResult.errors === 1 ? '' : 's'} mapped`
                  : 'No project frames found'}
              </strong>
              <p>
                {ingestResult.message ??
                  `${ingestResult.ignoredFrames} frame${ingestResult.ignoredFrames === 1 ? '' : 's'} pointed outside the project and were ignored.`}
              </p>
            </div>
          </div>
        ) : null}
      </section>

      <div className="issues-layout runtime-layout">
        <section className="issue-list-panel">
          <div className="issue-list-header">
            <span>Runtime findings · {runtimeDiagnostics.length}</span>
            {runtimeDiagnostics[0] ? <span className="muted small">Latest {timeAgo(runtimeDiagnostics[0].createdAt)}</span> : null}
          </div>

          {runtimeDiagnostics.length === 0 ? (
            <div className="list-empty">
              <Icon name="terminal" size={22} />
              <p>Paste an error above to create your first runtime finding.</p>
            </div>
          ) : (
            <div className="issue-list">
              {runtimeDiagnostics.map((diagnostic) => (
                <button
                  key={diagnostic.id}
                  type="button"
                  className={`issue-row issue-${diagnostic.severity} ${selectedId === diagnostic.id ? 'selected' : ''}`}
                  onClick={() => onSelect(diagnostic.id)}
                >
                  <span className={`issue-stripe stripe-${diagnostic.severity}`} />
                  <span className="issue-main">
                    <span className="issue-top">
                      <SeverityBadge severity={diagnostic.severity} compact />
                      <span className="issue-desc">{diagnostic.description}</span>
                    </span>
                    <span className="issue-meta">
                      <span className="mono issue-file">{diagnostic.relativeFile}:{diagnostic.line}</span>
                      <SourceTag source="runtime" />
                      <span className="rule-id mono">{diagnostic.errorType}</span>
                      {diagnostic.status !== 'proposed' ? <StatusBadge status={diagnostic.status} /> : null}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="issue-detail-panel">
          {selected ? (
            <IssueDetail
              project={project}
              diagnostic={selected}
              onApply={onApply}
              onReject={onReject}
              onRevert={onRevert}
              onVerify={onVerify}
              busy={actionBusy}
              verification={verification}
            />
          ) : (
            <div className="detail-placeholder">
              <div className="detail-placeholder-icon">
                <Icon name="terminal" size={26} />
              </div>
              <h3>Runtime context</h3>
              <p>Runtime findings show the exact stack frame, file and line. Select one to inspect it and run verification.</p>
              <div className="placeholder-points">
                <span><Icon name="cpu" size={13} /> Parsed on this machine</span>
                <span><Icon name="file" size={13} /> Frames outside the project are ignored</span>
                <span><Icon name="sparkles" size={13} /> Use AI review for a suggested fix</span>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
