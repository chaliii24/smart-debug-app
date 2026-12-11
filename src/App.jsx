import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Sidebar } from './components/Sidebar.jsx';
import { Topbar } from './components/Topbar.jsx';
import { Overview } from './components/Overview.jsx';
import { IssuesPage } from './components/IssuesPage.jsx';
import { RuntimePage } from './components/RuntimePage.jsx';
import { AiPage } from './components/AiPage.jsx';
import { ReportsPage } from './components/ReportsPage.jsx';
import { BaselinePage } from './components/BaselinePage.jsx';
import { SettingsPage } from './components/SettingsPage.jsx';
import { AddProjectModal } from './components/AddProjectModal.jsx';
import { ConfirmDialog } from './components/ConfirmDialog.jsx';
import { Toasts } from './components/Toasts.jsx';
import { Icon } from './components/Icons.jsx';
import { api } from './lib/api.js';
import { plural, timeAgo } from './lib/format.js';

const DEFAULT_FILTERS = {
  query: '',
  severity: 'all',
  source: 'all',
  language: 'all',
  file: null,
  origin: 'all',
  fixable: false,
  status: 'all',
  sort: 'severity',
};

const LAST_PROJECT_KEY = 'smartdebug.lastProject';

export default function App() {
  const [meta, setMeta] = useState(null);
  const [projects, setProjects] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [page, setPage] = useState('overview');
  const [analysis, setAnalysis] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState(null);
  const [watcher, setWatcher] = useState({ running: false, projectId: null });
  const [watcherBusy, setWatcherBusy] = useState(false);
  const [settings, setSettings] = useState(null);
  const [ollama, setOllama] = useState(null);
  const [ollamaLoading, setOllamaLoading] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [selected, setSelected] = useState(null);
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [toasts, setToasts] = useState([]);
  const [addOpen, setAddOpen] = useState(false);
  const [addBusy, setAddBusy] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [verification, setVerification] = useState(null);
  const [runtimeText, setRuntimeText] = useState('');
  const [ingesting, setIngesting] = useState(false);
  const [ingestResult, setIngestResult] = useState(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState(null);
  const [model, setModel] = useState('');
  const [booted, setBooted] = useState(false);
  const [bootError, setBootError] = useState('');
  const [reportsKey, setReportsKey] = useState(0);
  const [openReportId, setOpenReportId] = useState(null);

  const toastId = useRef(0);
  const activeProject = useMemo(
    () => projects.find((project) => project.id === activeId) ?? null,
    [projects, activeId]
  );

  const notify = useCallback((type, title, message = '') => {
    const id = ++toastId.current;
    setToasts((current) => [...current, { id, type, title, message }]);
    setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 5200);
  }, []);

  const dismissToast = (id) => setToasts((current) => current.filter((toast) => toast.id !== id));

  const refreshOllama = useCallback(async () => {
    setOllamaLoading(true);
    try {
      const response = await api.ai.status();
      if (response?.ok) {
        setOllama(response.data.status);
        const models = response.data.status.models ?? [];
        setModel((current) => current || models[0]?.name || '');
      } else {
        setOllama({ available: false, models: [], error: response?.error?.message ?? 'Could not reach Ollama.' });
      }
    } catch (error) {
      setOllama({ available: false, models: [], error: error?.message ?? 'Could not reach Ollama.' });
    } finally {
      setOllamaLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!api) {
      setBootError('The desktop bridge is unavailable. Launch SmartDebug through Electron.');
      setBooted(true);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const [metaRes, projectsRes, settingsRes] = await Promise.all([
          api.app.meta(),
          api.projects.list(),
          api.settings.get(),
        ]);
        if (cancelled) return;

        if (metaRes?.ok) setMeta(metaRes.data);
        const list = projectsRes?.ok ? projectsRes.data.projects : [];
        setProjects(list);

        if (settingsRes?.ok) {
          setSettings(settingsRes.data.settings);
          setModel(settingsRes.data.settings.ollamaModel ?? '');
        }

        const remembered = localStorage.getItem(LAST_PROJECT_KEY);
        const initial = list.find((project) => project.id === remembered) ?? list[0] ?? null;
        setActiveId(initial?.id ?? null);
        setBooted(true);

        // A tray or shortcut request may have opened the dashboard on a specific page.
        try {
          const intentResponse = await api.app.consumeIntent();
          const intent = intentResponse?.ok ? intentResponse.data.intent : null;
          if (intent?.page) setPage(intent.page);
          if (intent?.reportId) setOpenReportId(intent.reportId);
        } catch {
          /* Older hosts do not send navigation intents. */
        }
      } catch (error) {
        if (!cancelled) {
          setBootError(error?.message ?? 'SmartDebug could not start.');
          setBooted(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!activeId) {
      setAnalysis(null);
      setSelected(null);
      setSelectedId(null);
      setWatcher({ running: false, projectId: null });
      return;
    }

    localStorage.setItem(LAST_PROJECT_KEY, activeId);
    let cancelled = false;

    (async () => {
      const [analysisRes, watcherRes] = await Promise.all([
        api.analysis.list({ projectId: activeId }),
        api.watcher.status(),
      ]);
      if (cancelled) return;

      setAnalysis(analysisRes?.ok ? analysisRes.data : null);
      const status = watcherRes?.ok ? watcherRes.data : { running: false, projectId: null };
      setWatcher({ running: Boolean(status.running) && status.projectId === activeId, projectId: status.projectId });
      setSelected(null);
      setSelectedId(null);
      setFilters((current) => ({ ...current, file: null }));
      setIngestResult(null);
      setAiResult(null);
      setVerification(null);
    })();

    return () => {
      cancelled = true;
    };
  }, [activeId]);

  useEffect(() => {
    if (!api) return undefined;

    const offs = [
      api.events.onProgress((payload) => {
        if (payload?.projectId === activeId) setProgress(payload);
      }),
      api.events.onComplete((payload) => {
        if (payload?.projectId !== activeId) return;
        setScanning(false);
        setAnalysis(payload);
        setProgress(null);
      }),
      api.events.onUpdated((payload) => {
        if (payload?.projectId !== activeId) return;
        setAnalysis((current) => (current ? { ...current, ...payload } : payload));
        setSelected((current) => {
          if (!current) return current;
          const next = payload.diagnostics?.find((diagnostic) => diagnostic.id === current.id);
          return next ? { ...current, ...next } : current;
        });
      }),
      api.events.onError((payload) => {
        if (payload?.projectId === activeId) {
          notify('error', 'Analysis error', `${payload.file}: ${payload.message}`);
        }
      }),
    ];

    return () => offs.forEach((off) => off?.());
  }, [activeId, notify]);

  useEffect(() => {
    if (!activeId) return;
    refreshOllama();
  }, [activeId, refreshOllama]);

  useEffect(() => {
    if (!api) return undefined;
    const offs = [
      api.events.onNavigate((payload) => {
        if (payload?.page) setPage(payload.page);
        if (payload?.reportId) setOpenReportId(payload.reportId);
        setReportsKey((current) => current + 1);
      }),
      api.events.onReports(() => setReportsKey((current) => current + 1)),
    ];
    return () => offs.forEach((off) => off?.());
  }, []);

  const scan = async () => {
    if (!activeProject || scanning) return;
    setScanning(true);
    setProgress({ phase: 'starting', current: 0, total: 0, relativeFile: 'Preparing…' });
    setSelected(null);
    setSelectedId(null);
    setVerification(null);

    const response = await api.analysis.scan({ projectId: activeProject.id });
    setScanning(false);
    setProgress(null);

    if (response?.ok) {
      setAnalysis(response.data);
      notify(
        'success',
        'Scan complete',
        `${plural(response.data.summary.total, 'finding')} in ${plural(response.data.summary.files, 'file')}.`
      );
    } else {
      notify('error', 'Scan failed', response?.error?.message ?? 'Unknown error.');
    }
  };

  const toggleWatcher = async () => {
    if (!activeProject) return;
    setWatcherBusy(true);
    try {
      if (watcher.running) {
        const response = await api.watcher.stop();
        if (response?.ok) {
          setWatcher({ running: false, projectId: null });
          notify('info', 'Watcher paused', 'Changes are no longer tracked automatically.');
        } else {
          notify('error', 'Could not stop the watcher', response?.error?.message ?? '');
        }
      } else {
        const response = await api.watcher.start({ projectId: activeProject.id });
        if (response?.ok) {
          setWatcher({ running: true, projectId: activeProject.id });
          notify('success', 'Watching for changes', 'Changed files are re-analysed automatically.');
        } else {
          notify('error', 'Could not start the watcher', response?.error?.message ?? '');
        }
      }
    } finally {
      setWatcherBusy(false);
    }
  };

  const navigate = (nextPage, patch = null) => {
    if (nextPage !== page) {
      setSelected(null);
      setSelectedId(null);
      setVerification(null);
    }
    setPage(nextPage);
    if (patch) setFilters((current) => ({ ...current, ...patch }));
  };

  const selectIssue = async (id, nextPage = null) => {
    if (!activeProject) return;
    if (nextPage) setPage(nextPage);
    setSelectedId(id);
    const response = await api.analysis.get({ projectId: activeProject.id, id });
    if (response?.ok) {
      setSelected(response.data.diagnostic);
    } else {
      setSelected(null);
      notify('error', 'Could not open finding', response?.error?.message ?? '');
    }
  };

  const mergeSummary = (summary) => {
    if (!summary) return;
    setAnalysis((current) => {
      if (!current) return current;
      const diagnostics = current.diagnostics.map((diagnostic) =>
        diagnostic.id === summary.id ? { ...diagnostic, ...summary } : diagnostic
      );
      return { ...current, diagnostics };
    });
    setSelected((current) => (current && current.id === summary.id ? { ...current, ...summary } : current));
  };

  const applyDiagnostic = async (diagnostic) => {
    if (!activeProject) return;
    setActionBusy(true);
    const response = await api.fix.apply({ projectId: activeProject.id, id: diagnostic.id });
    setActionBusy(false);

    if (!response?.ok) {
      notify('error', 'Fix was not applied', response?.error?.message ?? '');
      return;
    }

    mergeSummary(response.data.diagnostic);
    notify(
      'success',
      'Fix applied',
      `A backup was saved before writing ${diagnostic.relativeFile}.`
    );
  };

  const rejectDiagnostic = async (diagnostic) => {
    if (!activeProject) return;
    const response = await api.fix.reject({ projectId: activeProject.id, id: diagnostic.id });
    if (response?.ok) {
      mergeSummary(response.data.diagnostic);
      notify('info', 'Suggestion rejected', 'The file was not modified.');
    } else {
      notify('error', 'Could not reject suggestion', response?.error?.message ?? '');
    }
  };

  const revertDiagnostic = async (diagnostic) => {
    if (!activeProject) return;
    setActionBusy(true);
    const response = await api.fix.revert({ projectId: activeProject.id, id: diagnostic.id });
    setActionBusy(false);
    if (response?.ok) {
      mergeSummary(response.data.diagnostic);
      notify('success', 'Backup restored', `${diagnostic.relativeFile} is back to its previous contents.`);
    } else {
      notify('error', 'Could not restore the backup', response?.error?.message ?? '');
    }
  };

  const verifyDiagnostic = async (id) => {
    if (!activeProject) return;
    setVerification({ id, running: true, result: null });
    const response = await api.verify.run({ projectId: activeProject.id, diagnosticId: id });
    if (response?.ok) {
      setVerification({ id, running: false, result: response.data.result });
      if (response.data.result.passed) {
        notify('success', 'Verification passed', 'The configured command exited successfully.');
      } else {
        notify('warning', 'Verification failed', `Exit code ${response.data.result.exitCode ?? 'unknown'}. Check the output.`);
      }
    } else {
      setVerification({ id, running: false, result: null });
      notify('error', 'Verification could not run', response?.error?.message ?? '');
    }
  };

  const ingestRuntime = async () => {
    if (!activeProject) return;
    setIngesting(true);
    const response = await api.runtime.ingest({ projectId: activeProject.id, text: runtimeText });
    setIngesting(false);

    if (!response?.ok) {
      notify('error', 'Could not parse the trace', response?.error?.message ?? '');
      return;
    }

    setIngestResult(response.data);
    setAnalysis((current) => ({
      ...(current ?? { scannedAt: new Date().toISOString(), failures: [] }),
      summary: response.data.summary,
      diagnostics: response.data.diagnostics,
    }));
    notify(
      response.data.errors > 0 ? 'success' : 'info',
      response.data.errors > 0 ? 'Runtime error captured' : 'No project frames',
      response.data.errors > 0
        ? `${plural(response.data.errors, 'error')} mapped to project files.`
        : 'Paste a trace that points inside this project.'
    );

    const first = response.data.diagnostics?.find((diagnostic) => diagnostic.source === 'runtime');
    if (first) await selectIssue(first.id);
  };

  const runAi = async (file) => {
    if (!activeProject) return;
    setAiBusy(true);
    setAiResult(null);
    const response = await api.ai.analyze({
      projectId: activeProject.id,
      file,
      model: model || undefined,
    });
    setAiBusy(false);

    if (!response?.ok) {
      setAiResult({ ok: false, message: response?.error?.message ?? 'AI review failed.' });
      notify('error', 'AI review failed', response?.error?.message ?? '');
      return;
    }

    setAnalysis((current) => ({
      ...(current ?? { scannedAt: new Date().toISOString(), failures: [] }),
      summary: response.data.summary,
      diagnostics: response.data.diagnostics,
    }));
    setAiResult({
      ok: true,
      count: response.data.created ?? response.data.diagnostics.length,
      message: `${response.data.model} responded in ${Math.round(response.data.durationMs / 100) / 10}s. Review every diff before applying.`,
    });
    notify('success', 'AI review complete', `${plural(response.data.created ?? response.data.diagnostics.length, 'suggestion')} added.`);
  };

  const addProject = async (payload) => {
    setAddBusy(true);
    try {
      // The add form and the ZIP importer already store the project and return its result.
      const response = payload?.project?.id
        ? { ok: true, data: payload }
        : await api.projects.add(payload);
      if (!response?.ok) {
        notify('error', 'Could not add project', response?.error?.message ?? '');
        return;
      }
      const listResponse = await api.projects.list();
      if (listResponse?.ok) setProjects(listResponse.data.projects);
      setActiveId(response.data.project.id);
      setPage('overview');
      setAddOpen(false);
      const baselineCreated = Boolean(response.data.baseline?.id);
      notify(
        response.data.duplicate ? 'info' : 'success',
        response.data.duplicate ? 'Project already monitored' : 'Project added',
        response.data.duplicate
          ? response.data.project.path
          : baselineCreated
            ? 'The original code was analysed and saved as an immutable baseline.'
            : response.data.project.path
      );
    } finally {
      setAddBusy(false);
    }
  };

  const saveProjectSettings = async (projectId, form) => {
    setActionBusy(true);
    const response = await api.projects.update({ projectId, settings: form });
    setActionBusy(false);
    if (response?.ok) {
      setProjects((current) => current.map((project) => (project.id === projectId ? response.data.project : project)));
      notify('success', 'Project settings saved');
    } else {
      notify('error', 'Could not save settings', response?.error?.message ?? '');
    }
  };

  const saveGlobalSettings = async (form) => {
    setActionBusy(true);
    const response = await api.settings.update({ settings: form });
    setActionBusy(false);
    if (response?.ok) {
      setSettings(response.data.settings);
      setModel(response.data.settings.ollamaModel ?? '');
      notify('success', 'Settings saved');
    } else {
      notify('error', 'Could not save settings', response?.error?.message ?? '');
    }
  };

  const saveModel = async () => {
    await saveGlobalSettings({ ...(settings ?? {}), ollamaModel: model });
  };

  const removeProject = (project) => {
    setConfirm({
      title: `Remove ${project.name}?`,
      message: 'This only removes the project from SmartDebug. Files on disk are never deleted.',
      confirmLabel: 'Remove project',
      tone: 'danger',
      onConfirm: async () => {
        setConfirm(null);
        setActionBusy(true);
        const response = await api.projects.remove({ projectId: project.id });
        setActionBusy(false);
        if (!response?.ok) {
          notify('error', 'Could not remove project', response?.error?.message ?? '');
          return;
        }
        const listResponse = await api.projects.list();
        const list = listResponse?.ok ? listResponse.data.projects : [];
        setProjects(list);
        setActiveId(list[0]?.id ?? null);
        setPage('overview');
        notify('info', 'Project removed', 'No files were deleted.');
      },
    });
  };

  const confirmApply = (diagnostic) => {
    setConfirm({
      title: 'Apply this correction?',
      message: `SmartDebug will back up ${diagnostic.relativeFile} and write the corrected code. You can revert from the backup at any time.`,
      confirmLabel: 'Apply fix',
      tone: 'default',
      onConfirm: async () => {
        setConfirm(null);
        await applyDiagnostic(diagnostic);
      },
    });
  };

  const confirmRevert = (diagnostic) => {
    setConfirm({
      title: 'Restore the previous file?',
      message: `${diagnostic.relativeFile} will be replaced with the backup created when the fix was applied.`,
      confirmLabel: 'Restore backup',
      tone: 'danger',
      onConfirm: async () => {
        setConfirm(null);
        await revertDiagnostic(diagnostic);
      },
    });
  };

  if (!booted) {
    return (
      <div className="boot-screen">
        <div className="boot-mark"><Icon name="bug" size={26} /></div>
        <h1>SmartDebug</h1>
        <p>Starting the local analysis engine…</p>
        <span className="spinner large" />
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="boot-screen">
        <div className="boot-mark error"><Icon name="alertCircle" size={26} /></div>
        <h1>SmartDebug could not start</h1>
        <p>{bootError}</p>
      </div>
    );
  }

  const issueCount = analysis?.summary?.total ?? 0;

  return (
    <div className="app-shell">
      <Sidebar
        projects={projects}
        activeProject={activeProject}
        onSelectProject={(id) => setActiveId(id)}
        onAddProject={() => setAddOpen(true)}
        onRemoveProject={removeProject}
        page={page}
        onNavigate={navigate}
        issueCount={issueCount}
        watcherRunning={watcher.running}
        ollamaAvailable={Boolean(ollama?.available)}
        meta={meta}
      />

      <div className="app-main">
        <Topbar
          project={activeProject}
          page={page}
          scanning={scanning}
          progress={progress}
          onScan={scan}
          watcherRunning={watcher.running}
          watcherBusy={watcherBusy}
          onToggleWatcher={toggleWatcher}
        />

        <main className="content">
          {page === 'overview' ? (
            <Overview
              project={activeProject}
              analysis={analysis}
              meta={meta}
              watcherRunning={watcher.running}
              ollama={ollama}
              scanning={scanning}
              onScan={scan}
              onNavigate={navigate}
              onAddProject={() => setAddOpen(true)}
              onSelectIssue={(id) => selectIssue(id, 'issues')}
              onFilterFile={(file) => {
                setPage('issues');
                setFilters((current) => ({ ...current, file, query: '' }));
              }}
            />
          ) : null}

          {page === 'baseline' ? (
            <BaselinePage project={activeProject} notify={notify} />
          ) : null}

          {page === 'issues' ? (
            <IssuesPage
              project={activeProject}
              analysis={analysis}
              filters={filters}
              onFiltersChange={setFilters}
              selected={selected}
              selectedId={selectedId}
              onSelect={selectIssue}
              onApply={confirmApply}
              onReject={rejectDiagnostic}
              onRevert={confirmRevert}
              onVerify={verifyDiagnostic}
              actionBusy={actionBusy}
              verification={verification}
            />
          ) : null}

          {page === 'runtime' ? (
            <RuntimePage
              project={activeProject}
              analysis={analysis}
              text={runtimeText}
              onTextChange={setRuntimeText}
              onIngest={ingestRuntime}
              ingesting={ingesting}
              ingestResult={ingestResult}
              selected={selected}
              selectedId={selectedId}
              onSelect={selectIssue}
              onApply={confirmApply}
              onReject={rejectDiagnostic}
              onRevert={confirmRevert}
              onVerify={verifyDiagnostic}
              actionBusy={actionBusy}
              verification={verification}
            />
          ) : null}

          {page === 'ai' ? (
            <AiPage
              project={activeProject}
              analysis={analysis}
              ollama={ollama}
              ollamaLoading={ollamaLoading}
              onRefreshOllama={refreshOllama}
              model={model}
              onModelChange={setModel}
              onSaveModel={saveModel}
              onAnalyze={runAi}
              aiBusy={aiBusy}
              aiResult={aiResult}
              selected={selected}
              selectedId={selectedId}
              onSelect={selectIssue}
              onApply={confirmApply}
              onReject={rejectDiagnostic}
              onRevert={confirmRevert}
              onVerify={verifyDiagnostic}
              actionBusy={actionBusy}
              verification={verification}
            />
          ) : null}

          {page === 'reports' ? (
            <ReportsPage openId={openReportId} refreshKey={reportsKey} />
          ) : null}

          {page === 'settings' ? (
            <SettingsPage
              project={activeProject}
              settings={settings}
              meta={meta}
              ollama={ollama}
              onSaveProject={saveProjectSettings}
              onSaveGlobal={saveGlobalSettings}
              onRemoveProject={removeProject}
              onReveal={(project) => api.projects.reveal({ projectId: project.id })}
              onOpenBackups={() => api.app.openBackups()}
              onRefreshOllama={refreshOllama}
              ollamaLoading={ollamaLoading}
              busy={actionBusy}
            />
          ) : null}

          <footer className="content-footer">
            <span>SmartDebug runs entirely on this machine.</span>
            <span className="mono">{analysis?.scannedAt ? `Last scan ${timeAgo(analysis.scannedAt)}` : 'No scan yet'}</span>
          </footer>
        </main>
      </div>

      <AddProjectModal
        open={addOpen}
        busy={addBusy}
        onClose={() => setAddOpen(false)}
        onAdded={addProject}
      />

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.title}
        message={confirm?.message}
        confirmLabel={confirm?.confirmLabel}
        tone={confirm?.tone}
        busy={actionBusy}
        onConfirm={() => confirm?.onConfirm?.()}
        onCancel={() => setConfirm(null)}
      />

      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
