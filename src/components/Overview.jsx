import { Icon } from './Icons.jsx';
import { HealthRing } from './HealthRing.jsx';
import { EmptyState } from './EmptyState.jsx';
import { SeverityBadge, SourceTag, Tag } from './Badge.jsx';
import { duration, healthScore, plural, timeAgo } from '../lib/format.js';

function StatCard({ label, value, hint, tone, icon, onClick }) {
  return (
    <button type="button" className={`stat-card stat-${tone}`} onClick={onClick}>
      <span className="stat-icon">
        <Icon name={icon} size={16} />
      </span>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
      <span className="stat-hint">{hint}</span>
    </button>
  );
}

function issueCounts(diagnostics) {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const diagnostic of diagnostics) counts[diagnostic.severity] = (counts[diagnostic.severity] ?? 0) + 1;
  return counts;
}

function topFiles(diagnostics, limit = 6) {
  const map = new Map();
  for (const diagnostic of diagnostics) {
    const entry = map.get(diagnostic.relativeFile) ?? { file: diagnostic.relativeFile, error: 0, warning: 0, info: 0, total: 0 };
    entry[diagnostic.severity] = (entry[diagnostic.severity] ?? 0) + 1;
    entry.total += 1;
    map.set(diagnostic.relativeFile, entry);
  }
  return [...map.values()].sort((a, b) => b.error - a.error || b.total - a.total).slice(0, limit);
}

export function Overview({
  project,
  analysis,
  meta,
  watcherRunning,
  ollama,
  scanning,
  onScan,
  onNavigate,
  onAddProject,
  onSelectIssue,
  onFilterFile,
}) {
  if (!project) {
    return (
      <div className="page">
        <EmptyState
          icon="folder"
          title="Add a project to get started"
          message="SmartDebug monitors any local folder: React, Node, TypeScript, plain HTML or CSS. Files are analysed on this machine only."
          action={
            <button type="button" className="button primary" onClick={onAddProject}>
              <Icon name="plus" size={15} />
              Add project
            </button>
          }
        />
      </div>
    );
  }

  if (!analysis) {
    return (
      <div className="page">
        <section className="hero-panel">
          <div>
            <span className="eyebrow">Ready to inspect</span>
            <h1>{project.name}</h1>
            <p className="mono hero-path">{project.path}</p>
          </div>
          <button type="button" className="button primary" onClick={onScan} disabled={scanning}>
            {scanning ? <span className="spinner" /> : <Icon name="refresh" size={15} />}
            {scanning ? 'Scanning…' : 'Run first scan'}
          </button>
        </section>

        <div className="setup-grid">
          <div className="panel">
            <h2>What a scan checks</h2>
            <ul className="check-list">
              <li><Icon name="check" size={14} /> ESLint rules for JavaScript and TypeScript</li>
              <li><Icon name="check" size={14} /> React hooks and JSX mistakes</li>
              <li><Icon name="check" size={14} /> HTML structure, ids and accessibility</li>
              <li><Icon name="check" size={14} /> CSS syntax and suspicious declarations</li>
              <li><Icon name="check" size={14} /> Exact corrected code for safe, mechanical fixes</li>
            </ul>
          </div>
          <div className="panel">
            <h2>How fixes work</h2>
            <ol className="step-list">
              <li><span>1</span> Review the before/after diff.</li>
              <li><span>2</span> Approve the change — SmartDebug writes a backup first.</li>
              <li><span>3</span> Run your verification command and confirm the result.</li>
            </ol>
            <p className="muted small">No file is ever modified automatically.</p>
          </div>
        </div>
      </div>
    );
  }

  const { summary, diagnostics, scannedAt, failures } = analysis;
  const counts = issueCounts(diagnostics);
  const score = healthScore(summary);
  const total = Math.max(1, summary.total);
  const files = topFiles(diagnostics);
  const recent = [...diagnostics]
    .sort((a, b) => {
      const rank = { error: 0, warning: 1, info: 2 };
      return rank[a.severity] - rank[b.severity] || a.relativeFile.localeCompare(b.relativeFile);
    })
    .slice(0, 6);

  return (
    <div className="page">
      <section className="hero-panel">
        <div className="hero-info">
          <span className="eyebrow">Workspace health</span>
          <h1>{project.name}</h1>
          <p className="mono hero-path">{project.path}</p>
          <div className="hero-tags">
            <Tag tone={watcherRunning ? 'teal' : 'neutral'}>
              <Icon name={watcherRunning ? 'activity' : 'pause'} size={11} />
              {watcherRunning ? 'Watching for changes' : 'Watcher paused'}
            </Tag>
            <Tag tone="neutral">
              <Icon name="clock" size={11} />
              Scanned {timeAgo(scannedAt)}
            </Tag>
            <Tag tone={ollama?.available ? 'violet' : 'neutral'}>
              <Icon name="sparkles" size={11} />
              {ollama?.available ? 'Local AI ready' : 'AI optional'}
            </Tag>
          </div>
        </div>
        <HealthRing score={score} />
      </section>

      <div className="stat-grid">
        <StatCard
          label="Errors"
          value={counts.error}
          hint={counts.error ? 'Fix these first' : 'No errors found'}
          tone="error"
          icon="alertCircle"
          onClick={() => onNavigate('issues', { severity: 'error' })}
        />
        <StatCard
          label="Warnings"
          value={counts.warning}
          hint={counts.warning ? 'Likely bugs or risks' : 'Nothing suspicious'}
          tone="warning"
          icon="alertTriangle"
          onClick={() => onNavigate('issues', { severity: 'warning' })}
        />
        <StatCard
          label="Suggestions"
          value={counts.info}
          hint="Low-risk improvements"
          tone="info"
          icon="info"
          onClick={() => onNavigate('issues', { severity: 'info' })}
        />
        <StatCard
          label="Auto-fixable"
          value={summary.fixable}
          hint="Exact corrected code ready"
          tone="teal"
          icon="wand"
          onClick={() => onNavigate('issues', { fixable: true })}
        />
      </div>

      <div className="panel severity-panel">
        <div className="panel-heading">
          <div>
            <h2>Findings by severity</h2>
            <p className="muted small">{plural(summary.total, 'finding')} across {plural(summary.files, 'file')}</p>
          </div>
          <button type="button" className="button ghost small" onClick={() => onNavigate('issues')}>
            View all
            <Icon name="arrowRight" size={13} />
          </button>
        </div>
        <div className="severity-bar" role="img" aria-label={`${counts.error} errors, ${counts.warning} warnings, ${counts.info} suggestions`}>
          {counts.error > 0 ? <span className="seg seg-error" style={{ width: `${(counts.error / total) * 100}%` }} /> : null}
          {counts.warning > 0 ? <span className="seg seg-warning" style={{ width: `${(counts.warning / total) * 100}%` }} /> : null}
          {counts.info > 0 ? <span className="seg seg-info" style={{ width: `${(counts.info / total) * 100}%` }} /> : null}
        </div>
        <div className="severity-legend">
          <SeverityBadge severity="error" count={counts.error} />
          <SeverityBadge severity="warning" count={counts.warning} />
          <SeverityBadge severity="info" count={counts.info} />
        </div>
      </div>

      <div className="two-column">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Files needing attention</h2>
              <p className="muted small">Ranked by errors, then total findings</p>
            </div>
          </div>
          {files.length === 0 ? (
            <p className="muted small">No findings. The workspace is clean.</p>
          ) : (
            <div className="file-list">
              {files.map((file) => (
                <button key={file.file} type="button" className="file-row" onClick={() => onFilterFile(file.file)}>
                  <span className="file-icon"><Icon name="file" size={14} /></span>
                  <span className="file-meta">
                    <span className="file-name mono">{file.file}</span>
                    <span className="file-bar">
                      {file.error > 0 ? <span className="seg seg-error" style={{ width: `${(file.error / file.total) * 100}%` }} /> : null}
                      {file.warning > 0 ? <span className="seg seg-warning" style={{ width: `${(file.warning / file.total) * 100}%` }} /> : null}
                      {file.info > 0 ? <span className="seg seg-info" style={{ width: `${(file.info / file.total) * 100}%` }} /> : null}
                    </span>
                  </span>
                  <span className="file-count">{file.total}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Recent findings</h2>
              <p className="muted small">Highest severity first</p>
            </div>
          </div>
          {recent.length === 0 ? (
            <p className="muted small">Nothing to review.</p>
          ) : (
            <div className="recent-list">
              {recent.map((diagnostic) => (
                <button key={diagnostic.id} type="button" className="recent-row" onClick={() => onSelectIssue(diagnostic.id)}>
                  <SeverityBadge severity={diagnostic.severity} compact />
                  <span className="recent-body">
                    <span className="recent-desc">{diagnostic.description}</span>
                    <span className="recent-file mono">{diagnostic.relativeFile}:{diagnostic.line}</span>
                  </span>
                  <SourceTag source={diagnostic.source} />
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="overview-footer">
        <div className="panel compact-panel">
          <h3>Languages</h3>
          <div className="chip-row">
            {Object.entries(summary.byLanguage ?? {}).map(([language, count]) => (
              <Tag key={language} tone="neutral">{language} · {count}</Tag>
            ))}
            {Object.keys(summary.byLanguage ?? {}).length === 0 ? <span className="muted small">No supported files yet.</span> : null}
          </div>
        </div>
        <div className="panel compact-panel">
          <h3>Scan details</h3>
          <div className="meta-grid">
            <span>Files scanned</span><strong>{summary.filesScanned ?? summary.files}</strong>
            <span>Duration</span><strong>{duration(summary.durationMs)}</strong>
            <span>Skipped</span><strong>{summary.filesSkipped ?? 0}</strong>
            <span>Engine</span><strong>{summary.eslintFailures ? 'ESLint + fallback rules' : 'ESLint + rules'}</strong>
          </div>
        </div>
        <div className="panel compact-panel">
          <h3>Quick actions</h3>
          <div className="quick-actions">
            <button type="button" className="quick-button" onClick={onScan} disabled={scanning}>
              <Icon name="refresh" size={15} />
              Rescan
            </button>
            <button type="button" className="quick-button" onClick={() => onNavigate('runtime')}>
              <Icon name="terminal" size={15} />
              Runtime error
            </button>
            <button type="button" className="quick-button" onClick={() => onNavigate('ai')}>
              <Icon name="sparkles" size={15} />
              AI review
            </button>
          </div>
          {failures?.length ? (
            <p className="muted small">{plural(failures.length, 'file')} could not be read.</p>
          ) : (
            <p className="muted small">Version {meta?.version ?? '1.0.0'} · local engine</p>
          )}
        </div>
      </div>
    </div>
  );
}
