import { useEffect, useState } from 'react';
import { Icon } from './Icons.jsx';
import { api } from '../lib/api.js';
import { plural } from '../lib/format.js';

export function SettingsPage({
  project,
  settings,
  meta,
  ollama,
  onSaveProject,
  onSaveGlobal,
  onRemoveProject,
  onReveal,
  onOpenBackups,
  onRefreshOllama,
  ollamaLoading,
  busy,
}) {
  const [projectForm, setProjectForm] = useState({
    name: '',
    runCommand: '',
    verificationCommand: '',
    aiEnabled: true,
  });
  const [globalForm, setGlobalForm] = useState({
    ollamaModel: settings?.ollamaModel ?? '',
    aiEnabled: settings?.aiEnabled !== false,
    notifications: settings?.notifications !== false,
    startAtLogin: settings?.startAtLogin === true,
    autoMonitor: settings?.autoMonitor !== false,
  });
  const [detected, setDetected] = useState(null);
  const [background, setBackground] = useState(null);
  const [scanningReports, setScanningReports] = useState(false);
  const [reportsNotice, setReportsNotice] = useState('');

  useEffect(() => {
    if (!project) return;
    setProjectForm({
      name: project.name,
      runCommand: project.settings?.runCommand ?? '',
      verificationCommand: project.settings?.verificationCommand ?? '',
      aiEnabled: project.settings?.aiEnabled !== false,
    });
    setDetected(null);
  }, [project]);

  useEffect(() => {
    setGlobalForm({
      ollamaModel: settings?.ollamaModel ?? '',
      aiEnabled: settings?.aiEnabled !== false,
      notifications: settings?.notifications !== false,
      startAtLogin: settings?.startAtLogin === true,
      autoMonitor: settings?.autoMonitor !== false,
    });
  }, [settings]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await api.background.status();
        if (!cancelled && response?.ok) setBackground(response.data.status);
      } catch {
        /* Background status is informational; the rest of the page still works. */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [settings]);

  const scanNow = async () => {
    setScanningReports(true);
    setReportsNotice('');
    const response = await api.background.scan().catch(() => null);
    setScanningReports(false);
    if (!response?.ok) {
      setReportsNotice(response?.error?.message ?? 'The scan failed.');
      return;
    }
    const status = await api.background.status();
    if (status?.ok) setBackground(status.data.status);
    setReportsNotice(
      `Scan complete. ${plural(response.data.summary?.total ?? 0, 'finding')} in ${plural(
        response.data.summary?.files ?? 0,
        'file'
      )}. A report was saved.`
    );
  };

  const detect = async () => {
    if (!project) return;
    const response = await api.projects.detect({ projectId: project.id });
    if (response?.ok) {
      setDetected(response.data.detected);
      setProjectForm((current) => ({
        ...current,
        runCommand: response.data.detected.runCommand || current.runCommand,
        verificationCommand: response.data.detected.verificationCommand || current.verificationCommand,
      }));
    }
  };

  if (!project) {
    return (
      <div className="page">
        <section className="panel">
          <h2>Settings</h2>
          <p className="muted">Add a project first. Global AI and backup settings appear here too.</p>
        </section>
        <GlobalSettings
          settings={settings}
          globalForm={globalForm}
          setGlobalForm={setGlobalForm}
          onSaveGlobal={onSaveGlobal}
          ollama={ollama}
          meta={meta}
          onOpenBackups={onOpenBackups}
          onRefreshOllama={onRefreshOllama}
          ollamaLoading={ollamaLoading}
          busy={busy}
          background={background}
          onScanNow={scanNow}
          scanningReports={scanningReports}
          reportsNotice={reportsNotice}
        />
      </div>
    );
  }

  return (
    <div className="page settings-page">
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Project</h2>
            <p className="muted small">Commands are only run when you press a button.</p>
          </div>
          <button type="button" className="button ghost small" onClick={detect}>
            <Icon name="zap" size={13} />
            Detect commands
          </button>
        </div>

        <label className="field">
          <span className="field-label">Display name</span>
          <input
            className="input"
            value={projectForm.name}
            onChange={(event) => setProjectForm({ ...projectForm, name: event.target.value })}
          />
        </label>

        <label className="field">
          <span className="field-label">Folder</span>
          <div className="input-row">
            <input className="input mono" value={project.path} readOnly />
            <button type="button" className="button secondary" onClick={() => onReveal(project)}>
              <Icon name="external" size={14} />
              Reveal
            </button>
          </div>
        </label>

        <div className="field-row">
          <label className="field">
            <span className="field-label">Run command <span className="optional">optional</span></span>
            <input
              className="input mono"
              value={projectForm.runCommand}
              onChange={(event) => setProjectForm({ ...projectForm, runCommand: event.target.value })}
              placeholder="npm run dev"
              spellCheck={false}
            />
            <span className="field-hint">Shown as a reference; SmartDebug does not start your dev server automatically.</span>
          </label>

          <label className="field">
            <span className="field-label">Verification command <span className="optional">optional</span></span>
            <input
              className="input mono"
              value={projectForm.verificationCommand}
              onChange={(event) => setProjectForm({ ...projectForm, verificationCommand: event.target.value })}
              placeholder="npm test"
              spellCheck={false}
            />
            <span className="field-hint">Run from the “Run verification” button after applying a fix.</span>
          </label>
        </div>

        {detected ? (
          <div className="detected-note">
            <Icon name="check" size={14} />
            Detected {detected.hasPackageJson ? 'package.json scripts' : 'a plain JavaScript entry point'}.
            {detected.verificationCommand ? ` Verification: ${detected.verificationCommand}.` : ''}
          </div>
        ) : null}

        <label className="toggle-row">
          <input
            type="checkbox"
            checked={projectForm.aiEnabled}
            onChange={(event) => setProjectForm({ ...projectForm, aiEnabled: event.target.checked })}
          />
          <span>
            <strong>Allow AI review for this project</strong>
            <small>Static analysis and rule-based fixes are always available.</small>
          </span>
        </label>

        <div className="settings-actions">
          <button
            type="button"
            className="button primary"
            onClick={() => onSaveProject(project.id, projectForm)}
            disabled={busy}
          >
            {busy ? <span className="spinner" /> : <Icon name="check" size={14} />}
            Save project settings
          </button>
        </div>
      </section>

      <GlobalSettings
        settings={settings}
        globalForm={globalForm}
        setGlobalForm={setGlobalForm}
        onSaveGlobal={onSaveGlobal}
        ollama={ollama}
        meta={meta}
        onOpenBackups={onOpenBackups}
        onRefreshOllama={onRefreshOllama}
        ollamaLoading={ollamaLoading}
        busy={busy}
      />

      <section className="panel danger-panel">
        <div>
          <h2>Remove project</h2>
          <p className="muted small">Removes it from SmartDebug. Files on disk are never deleted.</p>
        </div>
        <button type="button" className="button danger" onClick={() => onRemoveProject(project)} disabled={busy}>
          <Icon name="trash" size={14} />
          Remove {project.name}
        </button>
      </section>

      <section className="panel about-panel">
        <h2>About</h2>
        <div className="about-grid">
          <div><span>Version</span><strong>{meta?.version ?? '1.0.0'}</strong></div>
          <div><span>Electron</span><strong>{meta?.electron ?? '—'}</strong></div>
          <div><span>Node</span><strong>{meta?.node ?? '—'}</strong></div>
          <div><span>Platform</span><strong>{meta?.platform ?? '—'}</strong></div>
        </div>
        <p className="muted small">
          Languages: {(meta?.supportedExtensions ?? []).join(', ')}. ESLint, the built-in rule engine, PostCSS and parse5 run locally.
        </p>
      </section>
    </div>
  );
}

function GlobalSettings({
  globalForm,
  setGlobalForm,
  onSaveGlobal,
  ollama,
  meta,
  onOpenBackups,
  onRefreshOllama,
  ollamaLoading,
  busy,
  background,
  onScanNow,
  scanningReports,
  reportsNotice,
}) {
  return (
    <>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Local AI</h2>
            <p className="muted small">Optional. SmartDebug is fully functional without a model.</p>
          </div>
          <button type="button" className="button ghost small" onClick={onRefreshOllama} disabled={ollamaLoading}>
            {ollamaLoading ? <span className="spinner" /> : <Icon name="refresh" size={13} />}
            Refresh
          </button>
        </div>

        <div className="ai-inline-status">
          <span className={`status-dot ${ollama?.available ? 'online' : 'offline'}`} />
          <span>{ollama?.available ? `Connected to ${ollama.endpoint}` : ollama?.error ?? 'Ollama is not running'}</span>
          {ollama?.models?.length ? <span className="muted small">{ollama.models.length} model{ollama.models.length === 1 ? '' : 's'} installed</span> : null}
        </div>

        <div className="field-row">
          <label className="field">
            <span className="field-label">Default model</span>
            {ollama?.models?.length ? (
              <select
                className="select"
                value={globalForm.ollamaModel}
                onChange={(event) => setGlobalForm({ ...globalForm, ollamaModel: event.target.value })}
              >
                <option value="">First available model</option>
                {ollama.models.map((entry) => <option key={entry.name} value={entry.name}>{entry.name}</option>)}
              </select>
            ) : (
              <input
                className="input mono"
                value={globalForm.ollamaModel}
                onChange={(event) => setGlobalForm({ ...globalForm, ollamaModel: event.target.value })}
                placeholder="qwen2.5-coder:7b"
                spellCheck={false}
              />
            )}
          </label>

          <label className="toggle-row compact">
            <input
              type="checkbox"
              checked={globalForm.aiEnabled}
              onChange={(event) => setGlobalForm({ ...globalForm, aiEnabled: event.target.checked })}
            />
            <span>
              <strong>Enable AI globally</strong>
              <small>Turn off to hide AI review everywhere.</small>
            </span>
          </label>
        </div>

        <div className="settings-actions">
          <button type="button" className="button secondary" onClick={() => onSaveGlobal(globalForm)} disabled={busy}>
            <Icon name="check" size={14} />
            Save AI settings
          </button>
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Background mode</h2>
            <p className="muted small">
              SmartDebug runs in the Windows tray. Closing the dashboard hides it. Only
              “Exit SmartDebug” in the tray stops the agent.
            </p>
          </div>
          <button
            type="button"
            className="button ghost small"
            onClick={onScanNow}
            disabled={scanningReports}
          >
            {scanningReports ? <span className="spinner" /> : <Icon name="refresh" size={13} />}
            Scan now
          </button>
        </div>

        <div className="ai-inline-status">
          <span className={`status-dot ${background?.running ? 'online' : 'offline'}`} />
          <span>
            {background?.running
              ? `Monitoring ${background.projectName ?? 'a project'}`
              : 'Monitoring is paused'}
          </span>
          <span className="muted small">Ctrl+Shift+D opens · Ctrl+Shift+E latest report · Esc hides</span>
        </div>

        <p className="mono small backup-path">{background?.reportsDirectory ?? 'Loading…'}</p>
        {reportsNotice ? <p className="muted small">{reportsNotice}</p> : null}

        <label className="toggle-row">
          <input
            type="checkbox"
            checked={globalForm.notifications !== false}
            onChange={(event) => setGlobalForm({ ...globalForm, notifications: event.target.checked })}
          />
          <span>
            <strong>Show Windows notifications for serious errors</strong>
            <small>Reports are always saved, even when notifications are off.</small>
          </span>
        </label>

        <label className="toggle-row">
          <input
            type="checkbox"
            checked={globalForm.autoMonitor === true}
            onChange={(event) => setGlobalForm({ ...globalForm, autoMonitor: event.target.checked })}
          />
          <span>
            <strong>Start monitoring when SmartDebug starts</strong>
            <small>The last monitored project is scanned and watched in the background.</small>
          </span>
        </label>

        <label className="toggle-row">
          <input
            type="checkbox"
            checked={globalForm.startAtLogin === true}
            onChange={(event) => setGlobalForm({ ...globalForm, startAtLogin: event.target.checked })}
          />
          <span>
            <strong>Start SmartDebug when Windows starts</strong>
            <small>Uses the Windows login item. SmartDebug starts hidden in the tray.</small>
          </span>
        </label>

        <div className="settings-actions">
          <button
            type="button"
            className="button secondary"
            onClick={() => onSaveGlobal(globalForm)}
            disabled={busy}
          >
            <Icon name="check" size={14} />
            Save background settings
          </button>
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Backups</h2>
            <p className="muted small">Every applied fix is copied here before the file is written.</p>
          </div>
          <button type="button" className="button ghost small" onClick={onOpenBackups}>
            <Icon name="folder" size={13} />
            Open folder
          </button>
        </div>
        <p className="mono small backup-path">{meta?.backupRoot ?? 'Loading…'}</p>
        <p className="muted small">Backups are grouped by project and timestamp. Restore is available from the issue detail panel.</p>
      </section>
    </>
  );
}
