import { Icon } from './Icons.jsx';

const NAV = [
  { id: 'overview', label: 'Overview', icon: 'grid' },
  { id: 'baseline', label: 'Baseline', icon: 'layers' },
  { id: 'issues', label: 'Issues', icon: 'bug' },
  { id: 'runtime', label: 'Runtime', icon: 'terminal' },
  { id: 'ai', label: 'AI review', icon: 'sparkles' },
  { id: 'reports', label: 'Reports', icon: 'file' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

function projectInitial(name) {
  return (name || '?').trim().slice(0, 1).toUpperCase();
}

export function Sidebar({
  projects,
  activeProject,
  onSelectProject,
  onAddProject,
  onRemoveProject,
  page,
  onNavigate,
  issueCount,
  watcherRunning,
  ollamaAvailable,
  meta,
}) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">
          <Icon name="bug" size={20} strokeWidth={1.9} />
        </div>
        <div className="brand-text">
          <strong>SmartDebug</strong>
          <span>offline debugger</span>
        </div>
      </div>

      <div className="sidebar-section">
        <div className="sidebar-label">
          <span>Workspace</span>
          <button type="button" className="icon-button tiny" onClick={onAddProject} title="Add project" aria-label="Add project">
            <Icon name="plus" size={13} />
          </button>
        </div>

        <div className="project-list">
          {projects.length === 0 ? (
            <button type="button" className="project-empty" onClick={onAddProject}>
              <Icon name="plus" size={14} />
              Add your first project
            </button>
          ) : (
            projects.map((project) => {
              const active = project.id === activeProject?.id;
              return (
                <div key={project.id} className={`project-item ${active ? 'active' : ''}`} title={project.path}>
                  <button
                    type="button"
                    className="project-open"
                    onClick={() => onSelectProject(project.id)}
                  >
                    <span className="project-avatar">{projectInitial(project.name)}</span>
                    <span className="project-meta">
                      <span className="project-name">{project.name}</span>
                      <span className="project-path">{project.path}</span>
                    </span>
                    {active && watcherRunning ? <span className="live-dot" title="Watcher running" /> : null}
                  </button>
                  <button
                    type="button"
                    className="icon-button tiny project-delete"
                    aria-label={`Remove ${project.name}`}
                    title={`Remove ${project.name} from SmartDebug`}
                    onClick={() => onRemoveProject(project)}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      <nav className="nav">
        {NAV.map((item) => {
          const disabled =
            item.id !== 'settings' && item.id !== 'overview' && item.id !== 'reports' && !activeProject;
          return (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${page === item.id ? 'active' : ''}`}
              onClick={() => onNavigate(item.id)}
              disabled={disabled}
            >
              <Icon name={item.icon} size={16} />
              <span>{item.label}</span>
              {item.id === 'issues' && issueCount > 0 ? <span className="nav-badge">{issueCount}</span> : null}
              {item.id === 'ai' ? (
                <span
                  className={`status-dot ${ollamaAvailable ? 'online' : 'offline'}`}
                  title={ollamaAvailable ? 'Ollama is available' : 'Ollama is not running'}
                />
              ) : null}
            </button>
          );
        })}
      </nav>

      <div className="sidebar-footer">
        <div className="local-chip">
          <Icon name="shield" size={14} />
          <div>
            <strong>Local only</strong>
            <span>{ollamaAvailable ? 'Ollama connected' : 'No cloud services'}</span>
          </div>
        </div>
        <div className="sidebar-version">
          <span>Version {meta?.version ?? '1.0.0'}</span>
          <span className="mono">{meta?.platform === 'win32' ? 'win-x64' : meta?.platform ?? 'desktop'}</span>
        </div>
      </div>
    </aside>
  );
}
