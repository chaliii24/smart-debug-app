/**
 * Background agent.
 *
 * Owns the monitoring lifecycle: it scans monitored projects, starts the Chokidar watcher,
 * writes diagnostic reports and raises Windows notifications. It has no dependency on the
 * React renderer or on any BrowserWindow, so it keeps working when the dashboard is hidden.
 */
import { app, Notification } from 'electron';
import { ReportStore, buildReport } from './reports.js';

/** Minimum time between automatic reports for one project, to avoid write storms. */
const REPORT_INTERVAL_MS = 2_000;

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

export class BackgroundAgent {
  constructor({ store, backend, reportsRoot, getWindow, onStatusChange, notify = true }) {
    this.store = store;
    this.backend = backend;
    this.reports = new ReportStore(reportsRoot);
    this.getWindow = getWindow ?? (() => null);
    this.onStatusChange = onStatusChange ?? null;
    this.notificationsAllowed = notify !== false;
    this.lastReportAt = new Map();
    this.started = false;
    this.startedAt = new Date().toISOString();
  }

  async start({ silent = false } = {}) {
    if (this.started) return this.getStatus();
    this.started = true;

    const settings = this.store.getSettings();
    this.applyStartAtLogin(settings.startAtLogin);

    const projects = this.store.listProjects();
    const preferred = projects.find((project) => project.id === settings.monitoredProjectId);
    const project = preferred ?? projects[0] ?? null;

    if (project && settings.autoMonitor !== false) {
      await this.ensureMonitoring(project, { trigger: 'startup', silent });
    }

    this.publishStatus();
    return this.getStatus();
  }

  /**
   * Scan a project and start its watcher. Safe to call repeatedly: a running watcher for
   * the same project is reused, so there is never more than one Chokidar instance.
   */
  async ensureMonitoring(project, { trigger = 'startup', silent = false } = {}) {
    if (!project) return { ok: false, error: 'Project not found.' };

    const alreadyRunning =
      this.backend.watcher.running && this.backend.watcher.project?.id === project.id;

    if (!alreadyRunning) {
      if (this.backend.watcher.running) await this.backend.watcher.stop();

      // The original code must become an immutable baseline before monitoring starts.
      try {
        await this.backend.ensureBaseline?.(project);
      } catch (error) {
        this.backend.log?.(`Could not create the baseline: ${messageOf(error)}`);
      }

      const payload = await this.backend.scanProjectById(project.id);
      if (payload && !silent) await this.record(payload, project, trigger);
      this.backend.watcher.start(project);
      this.store.setMonitoredProject(project.id);
    }

    this.publishStatus();
    return { ok: true, ...this.getStatus() };
  }

  async monitorProject(projectId) {
    const project = this.store.getProject(projectId);
    if (!project) return { ok: false, error: 'Project not found.' };
    const result = await this.ensureMonitoring(project, { trigger: 'manual' });
    this.publishStatus();
    return result;
  }

  async stopMonitoring() {
    await this.backend.watcher.stop();
    this.store.setMonitoredProject(null);
    this.publishStatus();
    return { ok: true, ...this.getStatus() };
  }

  async toggleMonitoring() {
    if (this.backend.watcher.running) return this.stopMonitoring();
    const project = this.store.listProjects().find(
      (entry) => entry.id === this.store.getSettings().monitoredProjectId
    );
    const target = project ?? this.store.listProjects()[0];
    if (!target) return { ok: false, error: 'No project is configured.' };
    return this.monitorProject(target.id);
  }

  /** The dashboard can start or stop the watcher; persist that choice for the next start. */
  handleMonitoringChange({ running, projectId }) {
    this.store.setMonitoredProject(running ? projectId : null);
    this.publishStatus();
  }

  /** Called for every changed file that produced error-severity findings. */
  async handleSeriousDiagnostics({ project, diagnostics, summary }) {
    const errors = (diagnostics ?? []).filter((diagnostic) => diagnostic.severity === 'error');
    if (!project || errors.length === 0) return;

    const last = this.lastReportAt.get(project.id) ?? 0;
    if (Date.now() - last >= REPORT_INTERVAL_MS) {
      const analysis = this.backend.listAnalysis(project.id);
      if (analysis) {
        const full = this.backend.getEntry(project.id);
        const all = full ? [...full.diagnostics.values()] : [];
        await this.record(
          analysis,
          project,
          'file-change',
          all.length > 0 ? all : errors,
          full?.changes ?? null
        );
      }
    }

    if (!this.notificationsAllowed || this.store.getSettings().notifications === false) return;

    const window = this.getWindow();
    if (window && !window.isDestroyed() && window.isVisible() && window.isFocused()) return;

    this.showNotification(project, errors).catch(() => {});
  }

  showNotification(project, errors) {
    if (!Notification.isSupported()) return Promise.resolve();
    const first = errors[0];
    const introduced = errors.filter((error) => error.origin === 'introduced').length;
    const title = introduced
      ? `${introduced} new error${introduced === 1 ? '' : 's'} introduced in ${project.name}`
      : `${errors.length} error${errors.length === 1 ? '' : 's'} in ${project.name}`;
    const notification = new Notification({
      title,
      body: `${first.relativeFile ?? first.file}:${first.line} - ${first.description}${
        introduced ? ' (introduced after the baseline)' : ' (already in the baseline)'
      }`,
      silent: false,
    });
    notification.on('click', () => {
      this.onStatusChange?.({ openLatestReport: true });
    });
    notification.show();
    return Promise.resolve();
  }

  /** Save a report for the current analysis of a project. */
  async record(payload, project, trigger, detailDiagnostics = null, changes = null) {
    const diagnostics = detailDiagnostics ?? payload.diagnostics ?? [];
    const entry = this.backend.getEntry?.(project.id);
    const report = buildReport({
      project,
      trigger,
      summary: payload.summary,
      diagnostics,
      scannedAt: payload.scannedAt,
      changes: changes ?? payload.changes ?? entry?.changes ?? null,
    });
    this.lastReportAt.set(project.id, Date.now());

    try {
      await this.reports.save(report);
      this.onStatusChange?.({ report });
    } catch (error) {
      this.backend.log?.(`Could not save a diagnostic report: ${messageOf(error)}`);
    }
    return report;
  }

  /** Full scan requested from the tray or the dashboard. Always writes a report. */
  async scanNow(projectId) {
    const project =
      this.store.getProject(projectId) ??
      this.store.listProjects().find(
        (entry) => entry.id === this.store.getSettings().monitoredProjectId
      ) ??
      this.store.listProjects()[0];

    if (!project) return { ok: false, error: 'No project is configured.' };

    const payload = await this.backend.scanProjectById(project.id);
    if (!payload) return { ok: false, error: 'A scan is already running for this project.' };

    const entry = this.backend.getEntry(project.id);
    const diagnostics = entry ? [...entry.diagnostics.values()] : payload.diagnostics;
    const report = await this.record(payload, project, 'manual', diagnostics, entry?.changes ?? null);
    this.publishStatus();
    return { ok: true, report, summary: payload.summary, changes: entry?.changes ?? null };
  }

  applyStartAtLogin(enabled) {
    try {
      app.setLoginItemSettings({
        openAtLogin: Boolean(enabled),
        args: ['--hidden'],
      });
    } catch {
      /* Login items are only available on a packaged Windows build. */
    }
  }

  getStatus() {
    const settings = this.store.getSettings();
    const running = Boolean(this.backend.watcher.running);
    const projectId = running ? this.backend.watcher.project?.id ?? null : null;
    const projects = this.store.listProjects();
    const project = projects.find((entry) => entry.id === projectId) ?? null;

    return {
      running,
      projectId,
      projectName: project?.name ?? null,
      autoMonitor: settings.autoMonitor !== false,
      notifications: settings.notifications !== false,
      startAtLogin: Boolean(settings.startAtLogin),
      reportsDirectory: this.reports.directory,
      startedAt: this.startedAt,
      projects: projects.length,
    };
  }

  publishStatus() {
    try {
      this.onStatusChange?.({ status: this.getStatus() });
    } catch {
      /* status listeners must never break monitoring */
    }
  }

  async shutdown() {
    this.started = false;
    this.lastReportAt.clear();
    if (this.backend?.watcher?.running) {
      await this.backend.watcher.stop();
    }
  }
}
