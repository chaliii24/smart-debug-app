import { useCallback, useEffect, useState } from 'react';
import { Icon } from './Icons.jsx';
import { api } from '../lib/api.js';
import { formatTime, plural, timeAgo } from '../lib/format.js';

const TRIGGER_LABEL = {
  startup: 'Startup scan',
  'file-change': 'File change',
  manual: 'Manual scan',
};

function severityRank(severity) {
  return severity === 'error' ? 0 : severity === 'warning' ? 1 : 2;
}

export function ReportsPage({ openId, refreshKey }) {
  const [reports, setReports] = useState([]);
  const [selectedId, setSelectedId] = useState(openId ?? null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!api) {
      setLoading(false);
      return;
    }
    const response = await api.reports.list();
    const list = response?.ok ? response.data.reports : [];
    setReports(list);
    setSelectedId((current) => current ?? list[0]?.id ?? null);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (openId) setSelectedId(openId);
  }, [openId]);

  useEffect(() => {
    let cancelled = false;
    if (!selectedId || !api) {
      setReport(null);
      return undefined;
    }
    (async () => {
      const response = await api.reports.get({ id: selectedId });
      if (!cancelled) setReport(response?.ok ? response.data.report : null);
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const diagnostics = [...(report?.diagnostics ?? [])].sort(
    (a, b) => severityRank(a.severity) - severityRank(b.severity)
  );

  if (!loading && reports.length === 0) {
    return (
      <div className="page">
        <div className="empty-state">
          <div className="empty-icon">
            <Icon name="file" size={22} />
          </div>
          <div>
            <h3>No diagnostic reports yet</h3>
            <p>
              The background agent writes a report when a scan finds problems or when a
              watched file produces a serious error. Start the watcher or run a scan.
            </p>
          </div>
          <button type="button" className="button secondary" onClick={load}>
            <Icon name="refresh" size={14} />
            Refresh
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page reports-page">
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Diagnostic reports</h2>
            <p className="muted small">
              Saved locally by the background agent. Reports are never sent anywhere.
            </p>
          </div>
          <div className="topbar-actions">
            <button type="button" className="button ghost small" onClick={load}>
              <Icon name="refresh" size={13} />
              Refresh
            </button>
            <button
              type="button"
              className="button secondary small"
              onClick={async () => {
                const response = await api?.reports.openFolder();
                if (response && !response.ok) setNotice(response.error?.message ?? '');
              }}
            >
              <Icon name="folder" size={13} />
              Open folder
            </button>
          </div>
        </div>
        {notice ? <p className="muted small">{notice}</p> : null}
      </section>

      <div className="reports-layout">
        <section className="issue-list-panel">
          <div className="issue-list-header">
            <span>{plural(reports.length, 'report')}</span>
            <span className="filter-count">Newest first</span>
          </div>
          <div className="issue-list">
            {reports.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={`issue-row report-row ${entry.id === selectedId ? 'selected' : ''}`}
                onClick={() => setSelectedId(entry.id)}
              >
                <span className={`issue-stripe stripe-${entry.summary?.error ? 'error' : 'warning'}`} />
                <span className="issue-main">
                  <span className="issue-top">
                    <span className="issue-desc">
                      {entry.project?.name ?? 'Project'} — {TRIGGER_LABEL[entry.trigger] ?? entry.trigger}
                    </span>
                  </span>
                  <span className="issue-meta">
                    <span className="issue-file mono">{formatTime(entry.createdAt)}</span>
                    <span>{plural(entry.summary?.total ?? 0, 'finding')}</span>
                    <span>{plural(entry.summary?.error ?? 0, 'error')}</span>
                  </span>
                </span>
                <span className="issue-side">
                  <span className="muted small">{timeAgo(entry.createdAt)}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="issue-detail-panel">
          {report ? (
            <div className="issue-detail">
              <div className="detail-header">
                <div className="detail-title-row">
                  <span className="badge badge-error">
                    <Icon name="alertCircle" size={12} />
                    {plural(report.summary?.error ?? 0, 'error')}
                  </span>
                  <span className="badge badge-warning">
                    {plural(report.summary?.warning ?? 0, 'warning')}
                  </span>
                  <span className="detail-confidence">{timeAgo(report.createdAt)}</span>
                </div>
                <h2>{report.project?.name ?? 'Project'}</h2>
                <div className="detail-meta">
                  <span className="detail-file mono">{report.project?.path ?? ''}</span>
                  <span className="tag">{TRIGGER_LABEL[report.trigger] ?? report.trigger}</span>
                  <span className="muted small">{formatTime(report.createdAt)}</span>
                </div>
              </div>

              <div className="detail-section">
                <h3>Summary</h3>
                <div className="meta-grid">
                  <strong>{report.summary?.total ?? 0}</strong><span>Findings</span>
                  <strong>{report.summary?.error ?? 0}</strong><span>Errors</span>
                  <strong>{report.summary?.warning ?? 0}</strong><span>Warnings</span>
                  <strong>{report.summary?.fixable ?? 0}</strong><span>Auto-fixable</span>
                  <strong>{report.summary?.files ?? report.files?.length ?? 0}</strong><span>Files</span>
                </div>
                <p className="muted small">
                  Reports contain summaries only. Open the Issues page to apply a fix or read the
                  full diff.
                </p>
              </div>

              {report.baseline || report.changes ? (
                <div className="detail-section">
                  <h3>Baseline context</h3>
                  {report.baseline ? (
                    <p className="mono small">
                      Baseline {report.baseline.versionId}
                      {report.baseline.createdAt ? ` · ${formatTime(report.baseline.createdAt)}` : ''}
                    </p>
                  ) : null}
                  {report.changes ? (
                    <div className="meta-grid">
                      <strong>{report.changes.added ?? 0}</strong><span>Added files</span>
                      <strong>{report.changes.modified ?? 0}</strong><span>Modified files</span>
                      <strong>{report.changes.deleted ?? 0}</strong><span>Deleted files</span>
                      <strong>{report.changes.introduced ?? 0}</strong><span>Introduced findings</span>
                      <strong>{report.changes.preExisting ?? 0}</strong><span>Pre-existing findings</span>
                      <strong>{report.changes.introducedErrors ?? 0}</strong><span>New errors</span>
                      <strong>{report.changes.fixed ?? 0}</strong><span>Findings gone since baseline</span>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="detail-section">
                <h3>Findings</h3>
                {diagnostics.length === 0 ? (
                  <p className="muted small">No findings were stored in this report.</p>
                ) : (
                  <div className="report-findings">
                    {diagnostics.map((diagnostic) => (
                      <div key={diagnostic.id} className="report-finding">
                        <span className={`badge badge-${diagnostic.severity} badge-compact`}>
                          {diagnostic.severity}
                        </span>
                        <div className="recent-body">
                          <span className="recent-desc">{diagnostic.description}</span>
                          <span className="recent-file mono">
                            {diagnostic.relativeFile}:{diagnostic.line}
                            {diagnostic.ruleId ? ` · ${diagnostic.ruleId}` : ''}
                          </span>
                        </div>
                        {diagnostic.origin === 'introduced' ? <span className="badge badge-violet">new</span> : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="detail-placeholder">
              <div className="detail-placeholder-icon">
                <Icon name="file" size={22} />
              </div>
              <h3>Select a report</h3>
              <p>Choose a report on the left to read its summary and findings.</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
