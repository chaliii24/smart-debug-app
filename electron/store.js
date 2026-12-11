import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizeForCompare } from './project-files.js';

const DEFAULT_STATE = {
  version: 1,
  projects: [],
  settings: {
    ollamaModel: '',
    aiEnabled: true,
    notifications: true,
    startAtLogin: false,
    autoMonitor: true,
    monitoredProjectId: '',
  },
};

function sanitizeSettings(settings) {
  return {
    ollamaModel: typeof settings?.ollamaModel === 'string' ? settings.ollamaModel : '',
    aiEnabled: settings?.aiEnabled !== false,
    notifications: settings?.notifications !== false,
    startAtLogin: settings?.startAtLogin === true,
    autoMonitor: settings?.autoMonitor !== false,
    monitoredProjectId:
      typeof settings?.monitoredProjectId === 'string' ? settings.monitoredProjectId : '',
  };
}

function sanitizeProject(project) {
  if (!project || typeof project !== 'object') return null;
  if (typeof project.path !== 'string' || project.path.length === 0) return null;
  return {
    id: typeof project.id === 'string' && project.id ? project.id : crypto.randomUUID(),
    name: typeof project.name === 'string' && project.name ? project.name : path.basename(project.path),
    path: path.resolve(project.path),
    addedAt: project.addedAt ?? new Date().toISOString(),
    settings: {
      verificationCommand:
        typeof project.settings?.verificationCommand === 'string'
          ? project.settings.verificationCommand
          : '',
      runCommand:
        typeof project.settings?.runCommand === 'string' ? project.settings.runCommand : '',
      aiEnabled: project.settings?.aiEnabled !== false,
    },
  };
}

export class Store {
  constructor(filePath) {
    this.filePath = filePath;
    this.state = structuredClone(DEFAULT_STATE);
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      const projects = Array.isArray(parsed.projects)
        ? parsed.projects.map(sanitizeProject).filter(Boolean)
        : [];
      const unique = [];
      const seen = new Set();
      for (const project of projects) {
        const key = normalizeForCompare(project.path);
        if (seen.has(key)) continue;
        seen.add(key);
        unique.push(project);
      }

      this.state = {
        version: 1,
        projects: unique,
        settings: sanitizeSettings(parsed.settings),
      };
    } catch {
      this.state = structuredClone(DEFAULT_STATE);
    }
  }

  save() {
    const directory = path.dirname(this.filePath);
    fs.mkdirSync(directory, { recursive: true });
    const tempPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tempPath, this.filePath);
  }

  listProjects() {
    return this.state.projects.map((project) => structuredClone(project));
  }

  getProject(projectId) {
    const project = this.state.projects.find((entry) => entry.id === projectId);
    return project ? structuredClone(project) : null;
  }

  addProject({ name, projectPath, settings = {} }) {
    const resolved = path.resolve(projectPath);
    const duplicate = this.state.projects.find(
      (project) => normalizeForCompare(project.path) === normalizeForCompare(resolved)
    );
    if (duplicate) {
      return { project: structuredClone(duplicate), duplicate: true };
    }

    const project = sanitizeProject({
      id: crypto.randomUUID(),
      name: name || path.basename(resolved),
      path: resolved,
      settings,
    });

    this.state.projects.push(project);
    this.save();
    return { project: structuredClone(project), duplicate: false };
  }

  removeProject(projectId) {
    const before = this.state.projects.length;
    this.state.projects = this.state.projects.filter((project) => project.id !== projectId);
    const changed = this.state.projects.length !== before;
    if (this.state.settings.monitoredProjectId === projectId) {
      this.state.settings.monitoredProjectId = '';
    }
    if (changed) this.save();
    return changed;
  }

  updateProjectSettings(projectId, settings = {}) {
    const project = this.state.projects.find((entry) => entry.id === projectId);
    if (!project) return null;

    if (typeof settings.verificationCommand === 'string') {
      project.settings.verificationCommand = settings.verificationCommand.trim();
    }
    if (typeof settings.runCommand === 'string') {
      project.settings.runCommand = settings.runCommand.trim();
    }
    if (typeof settings.aiEnabled === 'boolean') {
      project.settings.aiEnabled = settings.aiEnabled;
    }
    if (typeof settings.name === 'string' && settings.name.trim()) {
      project.name = settings.name.trim();
    }

    this.save();
    return structuredClone(project);
  }

  updateSettings(settings = {}) {
    if (typeof settings.ollamaModel === 'string') {
      this.state.settings.ollamaModel = settings.ollamaModel.trim();
    }
    if (typeof settings.aiEnabled === 'boolean') {
      this.state.settings.aiEnabled = settings.aiEnabled;
    }
    if (typeof settings.notifications === 'boolean') {
      this.state.settings.notifications = settings.notifications;
    }
    if (typeof settings.startAtLogin === 'boolean') {
      this.state.settings.startAtLogin = settings.startAtLogin;
    }
    if (typeof settings.autoMonitor === 'boolean') {
      this.state.settings.autoMonitor = settings.autoMonitor;
    }
    this.save();
    return structuredClone(this.state.settings);
  }

  /** Remember which project the background agent monitors. */
  setMonitoredProject(projectId) {
    this.state.settings.monitoredProjectId = projectId ? String(projectId) : '';
    this.save();
    return this.state.settings.monitoredProjectId;
  }

  getSettings() {
    return structuredClone(this.state.settings);
  }
}
