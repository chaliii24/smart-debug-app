/**
 * Project file watcher. Emits debounced add/change/unlink events for project text files so
 * the renderer can re-analyse only what changed.
 *
 * The watcher covers any language, not only the files SmartDebug can lint: a change list
 * and a baseline must notice edits in PHP, Python, SQL and other projects too.
 */
import path from 'node:path';
import chokidar from 'chokidar';
import { IGNORED_DIRECTORIES, fileLabel, isSupportedFile } from '../shared/constants.js';

const EXTRA_TEXT_EXTENSIONS = new Set([
  '.py', '.pyw', '.php', '.java', '.cs', '.rb', '.go', '.rs', '.c', '.h', '.cc', '.cpp',
  '.hpp', '.kt', '.kts', '.swift', '.dart', '.scala', '.lua', '.pl', '.r', '.m',
  '.vue', '.svelte', '.astro', '.scss', '.sass', '.less', '.styl',
  '.json', '.jsonc', '.md', '.mdx', '.sql', '.yml', '.yaml', '.xml', '.toml', '.ini',
  '.cfg', '.conf', '.env', '.txt', '.csv', '.sh', '.bash', '.zsh', '.bat', '.cmd', '.ps1',
]);

function shouldIgnore(candidate) {
  const segments = String(candidate).split(/[\\/]/);
  return segments.some((segment) => IGNORED_DIRECTORIES.has(segment) || (segment.startsWith('.') && segment.length > 1));
}

function isTrackedFile(candidate) {
  const extension = path.extname(candidate).toLowerCase();
  if (!extension) return true;
  return isSupportedFile(candidate) || EXTRA_TEXT_EXTENSIONS.has(extension);
}

export class ProjectWatcher {
  constructor({ onEvent }) {
    this.onEvent = onEvent;
    this.watcher = null;
    this.project = null;
    this.pending = new Map();
    this.suppressedUntil = 0;
  }

  get running() {
    return Boolean(this.watcher);
  }

  start(project) {
    this.stop();
    this.project = project;
    this.watcher = chokidar.watch(project.path, {
      ignoreInitial: true,
      persistent: true,
      depth: 12,
      ignored: (candidate) => shouldIgnore(candidate) || !isTrackedFile(candidate),
      awaitWriteFinish: {
        stabilityThreshold: 250,
        pollInterval: 50,
      },
    });

    const queue = (type, file) => {
      if (!isTrackedFile(file)) return;
      if (Date.now() < this.suppressedUntil) return;
      const existing = this.pending.get(file);
      if (existing) clearTimeout(existing.timer);
      const timer = setTimeout(() => {
        this.pending.delete(file);
        if (!this.project) return;
        this.onEvent?.({
          projectId: this.project.id,
          type,
          file,
          relativeFile: fileLabel(this.project.path, file),
          at: new Date().toISOString(),
        });
      }, 350);
      this.pending.set(file, { timer, type });
    };

    this.watcher.on('add', (file) => queue('add', file));
    this.watcher.on('change', (file) => queue('change', file));
    this.watcher.on('unlink', (file) => queue('unlink', file));
    this.watcher.on('error', (error) => {
      this.onEvent?.({
        projectId: this.project?.id ?? null,
        type: 'error',
        message: error instanceof Error ? error.message : String(error),
        at: new Date().toISOString(),
      });
    });

    return { running: true, projectId: project.id };
  }

  /** Ignore events caused by our own writes for a short window. */
  suppress(milliseconds = 1200) {
    this.suppressedUntil = Date.now() + milliseconds;
  }

  async stop() {
    for (const entry of this.pending.values()) clearTimeout(entry.timer);
    this.pending.clear();
    if (this.watcher) {
      const watcher = this.watcher;
      this.watcher = null;
      this.project = null;
      await watcher.close().catch(() => {});
    }
    return { running: false };
  }
}
