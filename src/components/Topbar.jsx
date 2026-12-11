import { Icon } from './Icons.jsx';

const TITLES = {
  overview: 'Overview',
  baseline: 'Project baseline',
  issues: 'Issues',
  runtime: 'Runtime errors',
  ai: 'AI review',
  reports: 'Diagnostic reports',
  settings: 'Settings',
};

export function Topbar({
  project,
  page,
  scanning,
  progress,
  onScan,
  watcherRunning,
  watcherBusy,
  onToggleWatcher,
}) {
  const percent =
    progress && progress.total > 0 ? Math.min(100, Math.round((progress.current / progress.total) * 100)) : 0;

  return (
    <header className="topbar">
      <div className="topbar-main">
        <div className="breadcrumb">
          <span className="crumb-project">{project?.name ?? 'No project'}</span>
          <Icon name="chevronRight" size={13} className="crumb-sep" />
          <span className="crumb-page">{TITLES[page] ?? page}</span>
        </div>

        <div className="topbar-actions">
          <button
            type="button"
            className={`watcher-toggle ${watcherRunning ? 'on' : ''}`}
            onClick={onToggleWatcher}
            disabled={!project || watcherBusy}
            title={watcherRunning ? 'Pause file watching' : 'Watch files for changes'}
          >
            <Icon name={watcherRunning ? 'pause' : 'play'} size={13} />
            <span>{watcherRunning ? 'Live' : 'Watch'}</span>
          </button>

          <button type="button" className="button primary scan-button" onClick={onScan} disabled={!project || scanning}>
            {scanning ? <span className="spinner" /> : <Icon name="refresh" size={15} />}
            {scanning ? 'Scanning…' : 'Scan project'}
          </button>
        </div>
      </div>

      {scanning ? (
        <div className="scan-progress">
          <div className="scan-progress-bar">
            <span style={{ width: `${percent}%` }} />
          </div>
          <div className="scan-progress-meta">
            <span className="mono">{progress?.relativeFile ?? 'Preparing…'}</span>
            <span>{progress?.total ? `${progress.current}/${progress.total}` : ''}</span>
          </div>
        </div>
      ) : null}
    </header>
  );
}
