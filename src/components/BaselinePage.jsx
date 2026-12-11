import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from './Icons.jsx';
import { Tag } from './Badge.jsx';
import { api } from '../lib/api.js';
import { formatBytes, formatDate, formatTime, plural, timeAgo } from '../lib/format.js';

const TABS = [
  { id: 'overview', label: 'Baseline' },
  { id: 'knowledge', label: 'Knowledge map' },
  { id: 'changes', label: 'Changes' },
  { id: 'history', label: 'Version history' },
];

const STATUS_TONE = {
  added: 'teal',
  modified: 'warning',
  deleted: 'error',
  unchanged: 'neutral',
};

function Stat({ label, value, hint }) {
  return (
    <div className="baseline-stat">
      <strong>{value}</strong>
      <span>{label}</span>
      {hint ? <small>{hint}</small> : null}
    </div>
  );
}

export function BaselinePage({ project, notify }) {
  const [tab, setTab] = useState('overview');
  const [status, setStatus] = useState(null);
  const [knowledge, setKnowledge] = useState(null);
  const [compare, setCompare] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [confirmAction, setConfirmAction] = useState(null);
  const [search, setSearch] = useState('');
  const [versionView, setVersionView] = useState(null);
  const [ai, setAi] = useState(null);
  const [aiBusy, setAiBusy] = useState(false);

  const load = useCallback(async () => {
    if (!project || !api) return;
    setLoading(true);
    setError('');
    try {
      const [statusRes, compareRes, knowledgeRes] = await Promise.all([
        api.baseline.status({ projectId: project.id }),
        api.baseline.compare({ projectId: project.id }),
        api.knowledge.get({ projectId: project.id }),
      ]);
      if (statusRes?.ok) setStatus(statusRes.data);
      else setError(statusRes?.error?.message ?? 'Could not read the baseline.');
      if (compareRes?.ok) setCompare(compareRes.data);
      else setCompare(null);
      if (knowledgeRes?.ok) {
        setKnowledge(knowledgeRes.data.knowledge);
        setAi(knowledgeRes.data.ai ?? null);
      } else {
        setKnowledge(null);
      }
    } finally {
      setLoading(false);
    }
  }, [project]);

  useEffect(() => {
    setVersionView(null);
    setConfirmAction(null);
    setNotice('');
    load();
  }, [load]);

  // A file edit while this page is open must appear without pressing "Compare now".
  const refreshCompare = useCallback(async () => {
    if (!project || !api) return;
    const response = await api.baseline.compare({ projectId: project.id });
    if (response?.ok) setCompare(response.data);
  }, [project]);

  useEffect(() => {
    if (!project || !api?.events?.onUpdated) return undefined;
    return api.events.onUpdated((payload) => {
      if (payload?.projectId === project.id) refreshCompare();
    });
  }, [project, refreshCompare]);

  const files = knowledge?.files ?? [];
  const filteredFiles = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return files.slice(0, 200);
    return files
      .filter(
        (file) =>
          file.path.toLowerCase().includes(query) ||
          file.description.toLowerCase().includes(query) ||
          file.functions.some((fn) => fn.name.toLowerCase().includes(query))
      )
      .slice(0, 200);
  }, [files, search]);

  const changes = compare?.changes ?? status?.changes ?? null;
  const baseline = status?.baseline ?? null;

  const createBaseline = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await api.baseline.create({
        projectId: project.id,
        label: `Baseline ${formatDate(new Date().toISOString())}`,
      });
      if (!response?.ok) {
        setError(response?.error?.message ?? 'Could not create the baseline.');
        return;
      }
      notify?.('success', 'New baseline created', 'The previous versions are unchanged.');
      setConfirmAction(null);
      setNotice('A new immutable baseline was saved. Previous versions can still be restored.');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const restoreVersion = async (versionId) => {
    setBusy(true);
    setError('');
    try {
      const response = await api.baseline.restore({ projectId: project.id, versionId });
      if (!response?.ok) {
        setError(response?.error?.message ?? 'Could not restore that version.');
        return;
      }
      notify?.(
        'success',
        'Files restored',
        `${plural(response.data.restore.restored, 'file')} restored. Current files were backed up first.`
      );
      setConfirmAction(null);
      setNotice(
        `Restored ${plural(response.data.restore.restored, 'file')} from the snapshot. Backup: ${response.data.restore.backupPath}`
      );
      await load();
    } finally {
      setBusy(false);
    }
  };

  const describeWithAi = async () => {
    setAiBusy(true);
    setError('');
    try {
      const response = await api.knowledge.enrich({ projectId: project.id });
      if (!response?.ok) {
        setError(response?.error?.message ?? 'The local model could not describe the files.');
        return;
      }
      setAi(response.data);
      notify?.('success', 'Local AI descriptions added', 'They are stored next to the baseline, not inside it.');
    } finally {
      setAiBusy(false);
    }
  };

  const openVersion = async (versionId) => {
    const response = await api.baseline.get({ projectId: project.id, versionId });
    if (response?.ok) {
      setVersionView(response.data);
      setTab('history');
    } else {
      setError(response?.error?.message ?? 'Could not read that version.');
    }
  };

  if (!project) {
    return (
      <div className="page">
        <section className="panel">
          <h2>Project baseline</h2>
          <p className="muted">Import a project to create its first baseline.</p>
        </section>
      </div>
    );
  }

  return (
    <div className="page baseline-page">
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Project baseline</h2>
            <p className="muted small">
              The original code is captured once and never overwritten automatically. All files
              stay on this computer.
            </p>
          </div>
          <div className="topbar-actions">
            <button type="button" className="button ghost small" onClick={load} disabled={loading}>
              {loading ? <span className="spinner" /> : <Icon name="refresh" size={13} />}
              Refresh
            </button>
            <button
              type="button"
              className="button secondary small"
              onClick={() => api.baseline.openFolder({ projectId: project.id })}
            >
              <Icon name="folder" size={13} />
              Open folder
            </button>
          </div>
        </div>

        {baseline ? (
          <div className="baseline-banner">
            <div>
              <span className="eyebrow">Original baseline (import)</span>
              <strong>{baseline.label}</strong>
              <p className="mono small">
                {baseline.id} · {formatDate(baseline.createdAt)} {formatTime(baseline.createdAt)} ·{' '}
                {plural(baseline.fileCount ?? 0, 'file')} · {formatBytes(baseline.totalBytes ?? 0)}
              </p>
              {status?.latestVersion && status.latestVersion.id !== baseline.id ? (
                <p className="mono small">
                  Latest approved baseline: {status.latestVersion.label} ·{' '}
                  {formatDate(status.latestVersion.createdAt)}
                </p>
              ) : null}
              <p className="muted small">
                Latest known version: {plural(status?.working?.fileCount ?? 0, 'file')},{' '}
                {plural(status?.working?.diagnosticCount ?? 0, 'finding')} ·{' '}
                {status?.working?.savedAt ? timeAgo(status.working.savedAt) : 'not checked yet'}
              </p>
            </div>
            <Tag tone="teal">
              <Icon name="shield" size={11} />
              Original never overwritten
            </Tag>
          </div>
        ) : (
          <div className="baseline-banner empty">
            <div>
              <strong>No baseline yet</strong>
              <p className="muted small">
                Run a scan to capture the original code before you change any file.
              </p>
            </div>
          </div>
        )}

        {error ? (
          <div className="inline-error">
            <Icon name="alertCircle" size={14} />
            {error}
          </div>
        ) : null}
        {notice ? <p className="muted small">{notice}</p> : null}
      </section>

      <div className="tab-row baseline-tabs">
        {TABS.map((item) => (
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

      {tab === 'overview' ? (
        <div className="baseline-grid">
          <section className="panel">
            <h2>Knowledge summary</h2>
            <div className="baseline-stats">
              <Stat label="Files" value={knowledge?.stats?.files ?? 0} />
              <Stat label="Functions" value={knowledge?.stats?.functions ?? 0} />
              <Stat label="Components" value={knowledge?.stats?.components ?? 0} />
              <Stat label="Classes" value={knowledge?.stats?.classes ?? 0} />
              <Stat label="File links" value={knowledge?.stats?.imports ?? 0} />
              <Stat label="Tests" value={knowledge?.stats?.tests ?? 0} />
            </div>
            <p className="muted small">
              Generated {knowledge?.generatedAt ? timeAgo(knowledge.generatedAt) : 'from the latest baseline'}.
              This map is the context for future diagnostics.
            </p>
          </section>

          <section className="panel">
            <h2>Entry points</h2>
            {knowledge?.entryPoints?.length ? (
              <ul className="baseline-list">
                {knowledge.entryPoints.map((entry) => (
                  <li key={`${entry.path}-${entry.reason}`}>
                    <span className="mono">{entry.path}</span>
                    <span className="muted small">{entry.reason}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">No entry point was detected.</p>
            )}
          </section>

          <section className="panel">
            <h2>Package and configuration</h2>
            {knowledge?.package ? (
              <div className="meta-grid">
                <span>Name</span><strong>{knowledge.package.name ?? '—'}</strong>
                <span>Version</span><strong>{knowledge.package.version ?? '—'}</strong>
                <span>Dependencies</span><strong>{Object.keys(knowledge.package.dependencies ?? {}).length}</strong>
                <span>Dev dependencies</span><strong>{Object.keys(knowledge.package.devDependencies ?? {}).length}</strong>
                <span>Scripts</span><strong>{Object.keys(knowledge.package.scripts ?? {}).length}</strong>
              </div>
            ) : (
              <p className="muted small">No package.json was found.</p>
            )}
            {knowledge?.configs?.length ? (
              <div className="chip-row" style={{ marginTop: 10 }}>
                {knowledge.configs.slice(0, 10).map((config) => (
                  <Tag key={config} tone="neutral"><span className="mono">{config}</span></Tag>
                ))}
              </div>
            ) : null}
          </section>

          <section className="panel">
            <h2>Database</h2>
            {knowledge?.database?.tables?.length ? (
              <ul className="baseline-list">
                {knowledge.database.tables.slice(0, 12).map((table) => (
                  <li key={`${table.file}-${table.name}`}>
                    <span className="mono">{table.name}</span>
                    <span className="muted small">
                      {plural(table.columns.length, 'column')} · {table.file}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">No database schema was found.</p>
            )}
            {knowledge?.database?.queries?.length ? (
              <p className="muted small">{plural(knowledge.database.queries.length, 'query')} detected in the code.</p>
            ) : null}
          </section>
        </div>
      ) : null}

      {tab === 'knowledge' ? (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Files and descriptions</h2>
              <p className="muted small">
                Understand what each file does, which functions it exports and how it connects to
                other files.
              </p>
            </div>
            <div className="topbar-actions">
              <div className="search-field baseline-search">
                <Icon name="search" size={14} />
                <input
                  className="search-input"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search files, functions or descriptions…"
                  spellCheck={false}
                />
              </div>
              <button
                type="button"
                className="button ghost small"
                onClick={describeWithAi}
                disabled={aiBusy || !knowledge}
                title="Ask the locally installed Ollama model for short file descriptions"
              >
                {aiBusy ? <span className="spinner" /> : <Icon name="sparkles" size={13} />}
                {aiBusy ? 'Describing…' : 'Describe with local AI'}
              </button>
            </div>
          </div>

          {ai?.descriptions ? (
            <p className="muted small">
              Deepened by <strong>{ai.model}</strong> {ai.generatedAt ? timeAgo(ai.generatedAt) : ''}. Artificial
              descriptions are stored separately; the baseline stays unchanged.
            </p>
          ) : null}

          {filteredFiles.length === 0 ? (
            <p className="muted small">No file matches this search.</p>
          ) : (
            <div className="baseline-file-list">
              {filteredFiles.map((file) => (
                <div key={file.path} className="baseline-file">
                  <div className="baseline-file-head">
                    <span className="mono baseline-file-path">{file.path}</span>
                    <Tag tone="neutral">{file.language}</Tag>
                    {file.isTest ? <Tag tone="violet">Test</Tag> : null}
                  </div>
                  <p className="baseline-file-desc">{file.description}</p>
                  {ai?.descriptions?.[file.path] ? (
                    <p className="baseline-file-desc baseline-file-ai">
                      <Icon name="sparkles" size={11} />
                      {ai.descriptions[file.path]}
                    </p>
                  ) : null}
                  {file.functions.length ? (
                    <p className="muted small mono">
                      {file.functions.slice(0, 6).map((fn) => fn.name).join(', ')}
                      {file.functions.length > 6 ? ` +${file.functions.length - 6}` : ''}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          )}

          {knowledge?.businessLogic?.length ? (
            <div className="detail-section">
              <h3>Important business logic</h3>
              <div className="baseline-logic-grid">
                {knowledge.businessLogic.slice(0, 16).map((item) => (
                  <div key={`${item.file}-${item.name}`} className="baseline-logic">
                    <strong className="mono">{item.name}</strong>
                    <span className="muted small mono">{item.file}:{item.line}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === 'changes' ? (
        <div className="baseline-changes">
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h2>Current code versus the original baseline</h2>
                <p className="muted small">
                  A changed file is not an error. Only findings that were absent in the baseline
                  are marked as introduced.
                </p>
              </div>
              <div className="topbar-actions">
                <button type="button" className="button ghost small" onClick={load} disabled={loading}>
                  <Icon name="refresh" size={13} />
                  Compare now
                </button>
                <button
                  type="button"
                  className="button secondary small"
                  onClick={() => setConfirmAction({ type: 'create' })}
                  disabled={busy}
                >
                  <Icon name="layers" size={13} />
                  New baseline
                </button>
              </div>
            </div>

            {confirmAction?.type === 'create' ? (
              <div className="baseline-confirm">
                <p>
                  Create a new immutable baseline from the current code? The original baseline and
                  all previous versions stay available.
                </p>
                <div className="topbar-actions">
                  <button type="button" className="button ghost small" onClick={() => setConfirmAction(null)}>
                    Cancel
                  </button>
                  <button type="button" className="button primary small" onClick={createBaseline} disabled={busy}>
                    {busy ? <span className="spinner" /> : <Icon name="check" size={13} />}
                    Approve and create
                  </button>
                </div>
              </div>
            ) : null}

            <div className="baseline-stats">
              <Stat label="Added" value={changes?.summary?.baselineAdded ?? changes?.summary?.added ?? 0} hint="Not in the original baseline" />
              <Stat
                label="Modified"
                value={changes?.summary?.baselineModified ?? changes?.summary?.modified ?? 0}
                hint="Changed since the baseline"
              />
              <Stat label="Deleted" value={changes?.summary?.baselineDeleted ?? changes?.summary?.deleted ?? 0} hint="Missing from the project" />
              <Stat label="Introduced since import" value={changes?.diagnostics?.introduced ?? 0} hint="Not in the original baseline" />
              <Stat label="Pre-existing findings" value={changes?.diagnostics?.preExisting ?? 0} hint="Already in the original baseline" />
              <Stat label="New since last check" value={changes?.diagnostics?.newSincePrevious ?? 0} hint="Not in the latest known version" />
              <Stat label="New error files" value={changes?.diagnostics?.regressions?.length ?? 0} hint="Possible regressions" />
            </div>

            {changes?.diagnostics?.regressions?.length ? (
              <div className="baseline-regressions">
                <h3>
                  <Icon name="alertTriangle" size={13} />
                  Possible regressions
                </h3>
                {changes.diagnostics.regressions.slice(0, 8).map((entry) => (
                  <p key={`${entry.file}-${entry.line}`} className="mono small">
                    {entry.file}:{entry.line} — {entry.description}{' '}
                    {entry.fixAvailable ? (
                      <Tag tone="teal">Fix ready</Tag>
                    ) : (
                      <Tag tone="neutral">No automatic fix</Tag>
                    )}
                  </p>
                ))}
                <p className="muted small">
                  Open a finding in Issues to see the actual fix before you apply it.
                </p>
              </div>
            ) : null}

            {changes?.files?.length ? (
              <div className="baseline-change-list">
                {changes.files.map((file) => {
                  const hunk = changes.hunks?.find((entry) => entry.path === file.path);
                  const preview = file.preview;
                  const showPreview = (preview?.removed?.length ?? 0) + (preview?.added?.length ?? 0) > 0;
                  // A file can match the last scan yet differ from the original baseline.
                  const displayStatus = file.status === 'unchanged' ? file.baselineStatus : file.status;
                  return (
                    <div key={file.path} className="baseline-change-row">
                      <div className="baseline-change-main">
                        <Tag tone={STATUS_TONE[displayStatus] ?? 'neutral'}>{displayStatus}</Tag>
                        <span className="mono baseline-file-path">{file.path}</span>
                        <span className="muted small">
                          {displayStatus === 'modified'
                            ? `+${file.linesAdded ?? file.addedLines?.length ?? 0} / -${file.linesRemoved ?? file.removedLines?.length ?? 0} lines${
                                file.baselineStatus === 'added' ? ' · not in the baseline' : ''
                              }`
                            : file.baselineStatus !== 'unchanged'
                              ? `vs baseline: ${file.baselineStatus}`
                              : 'vs previous scan'}
                          {hunk ? ` · change starts at line ${hunk.line}` : ''}
                        </span>
                      </div>
                      {showPreview ? (
                        <div className="baseline-diff" role="table" aria-label={`Changes in ${file.path}`}>
                          {preview.removed.map((entry) => (
                            <div key={`removed-${entry.line}`} className="diff-row diff-removed">
                              <span className="diff-gutter">{entry.line}</span>
                              <span className="diff-sign">−</span>
                              <span className="diff-code">{entry.text || ' '}</span>
                            </div>
                          ))}
                          {preview.added.map((entry) => (
                            <div key={`added-${entry.line}`} className="diff-row diff-added">
                              <span className="diff-gutter">{entry.line}</span>
                              <span className="diff-sign">+</span>
                              <span className="diff-code">{entry.text || ' '}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="muted small">No files differ from the baseline.</p>
            )}

            {changes?.affected?.functions?.length ? (
              <div className="detail-section">
                <h3>Affected functions</h3>
                <div className="chip-row">
                  {changes.affected.functions.slice(0, 20).map((fn) => (
                    <Tag key={`${fn.file}-${fn.name}`} tone="violet">
                      <span className="mono">{fn.name}</span>
                    </Tag>
                  ))}
                </div>
              </div>
            ) : null}
          </section>
        </div>
      ) : null}

      {tab === 'history' ? (
        <div className="baseline-history">
          <section className="panel">
            <h2>Version history</h2>
            <p className="muted small">
              Every baseline is stored as its own immutable copy. Restoring a version writes the
              saved files back and keeps a backup of the current files.
            </p>
            <div className="baseline-version-list">
              {(status?.versions ?? []).map((version) => (
                <div key={version.id} className={`baseline-version ${versionView?.manifest?.id === version.id ? 'selected' : ''}`}>
                  <button type="button" className="baseline-version-main" onClick={() => openVersion(version.id)}>
                    <span className="baseline-version-title">
                      {version.label}
                      <Tag tone={version.kind === 'initial' ? 'teal' : 'neutral'}>{version.kind}</Tag>
                    </span>
                    <span className="mono small">
                      {version.id} · {formatDate(version.createdAt)} {formatTime(version.createdAt)} ·{' '}
                      {plural(version.fileCount ?? 0, 'file')}
                    </span>
                    <span className="muted small">
                      {plural(version.diagnostics?.error ?? 0, 'error')} ·{' '}
                      {plural(version.diagnostics?.warning ?? 0, 'warning')}
                    </span>
                  </button>
                  <div className="baseline-version-actions">
                    <button type="button" className="button ghost small" onClick={() => openVersion(version.id)}>
                      <Icon name="eye" size={12} />
                      View
                    </button>
                    <button
                      type="button"
                      className="button secondary small"
                      onClick={() => setConfirmAction({ type: 'restore', version })}
                      disabled={busy}
                    >
                      <Icon name="undo" size={12} />
                      Restore
                    </button>
                  </div>
                </div>
              ))}
              {status?.versions?.length === 0 ? <p className="muted small">No versions yet.</p> : null}
            </div>

            {confirmAction?.type === 'restore' ? (
              <div className="baseline-confirm">
                <p>
                  Restore <strong>{confirmAction.version.label}</strong>? Current files are backed up
                  first. Files that are not in the snapshot are kept. The baseline itself does not
                  change.
                </p>
                <div className="topbar-actions">
                  <button type="button" className="button ghost small" onClick={() => setConfirmAction(null)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="button danger small"
                    onClick={() => restoreVersion(confirmAction.version.id)}
                    disabled={busy}
                  >
                    {busy ? <span className="spinner" /> : <Icon name="undo" size={13} />}
                    Approve and restore
                  </button>
                </div>
              </div>
            ) : null}
          </section>

          {versionView?.manifest ? (
            <section className="panel">
              <h2>{versionView.manifest.label}</h2>
              <div className="meta-grid">
                <span>Created</span><strong>{formatDate(versionView.manifest.createdAt)} {formatTime(versionView.manifest.createdAt)}</strong>
                <span>Files</span><strong>{versionView.manifest.fileCount}</strong>
                <span>Size</span><strong>{formatBytes(versionView.manifest.totalBytes)}</strong>
                <span>Errors then</span><strong>{versionView.manifest.diagnostics?.error ?? 0}</strong>
                <span>Warnings then</span><strong>{versionView.manifest.diagnostics?.warning ?? 0}</strong>
              </div>
              <div className="detail-section">
                <h3>Stored files</h3>
                <div className="baseline-file-list compact">
                  {(versionView.manifest.files ?? []).slice(0, 120).map((file) => (
                    <div key={file.path} className="baseline-change-row">
                      <span className="mono baseline-file-path">{file.path}</span>
                      <span className="muted small mono">{file.hash.slice(0, 10)}…</span>
                    </div>
                  ))}
                </div>
                {(versionView.manifest.files ?? []).length > 120 ? (
                  <p className="muted small">Showing the first 120 files of this snapshot.</p>
                ) : null}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
