const { contextBridge, ipcRenderer, clipboard } = require('electron');

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

const subscribe = (channel, callback) => {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('smartdebug', {
  app: {
    meta: () => invoke('app:meta'),
    openBackups: () => invoke('app:openBackups'),
    hide: () => invoke('app:hide'),
    consumeIntent: () => invoke('app:consumeIntent'),
  },
  background: {
    status: () => invoke('background:status'),
    scan: (payload) => invoke('background:scan', payload),
    monitor: (payload) => invoke('background:monitor', payload),
    stop: () => invoke('background:stop'),
  },
  reports: {
    list: (payload) => invoke('reports:list', payload),
    latest: () => invoke('reports:latest'),
    get: (payload) => invoke('reports:get', payload),
    openFolder: () => invoke('reports:openFolder'),
  },
  projects: {
    list: () => invoke('projects:list'),
    browse: () => invoke('projects:browse'),
    importZip: () => invoke('projects:importZip'),
    add: (payload) => invoke('projects:add', payload),
    remove: (payload) => invoke('projects:remove', payload),
    update: (payload) => invoke('projects:update', payload),
    reveal: (payload) => invoke('projects:reveal', payload),
    detect: (payload) => invoke('projects:detect', payload),
  },
  settings: {
    get: () => invoke('settings:get'),
    update: (payload) => invoke('settings:update', payload),
  },
  baseline: {
    status: (payload) => invoke('baseline:status', payload),
    list: (payload) => invoke('baseline:list', payload),
    get: (payload) => invoke('baseline:get', payload),
    compare: (payload) => invoke('baseline:compare', payload),
    create: (payload) => invoke('baseline:create', payload),
    restore: (payload) => invoke('baseline:restore', payload),
    openFolder: (payload) => invoke('baseline:openFolder', payload),
  },
  knowledge: {
    get: (payload) => invoke('knowledge:get', payload),
    enrich: (payload) => invoke('knowledge:enrich', payload),
  },
  analysis: {
    scan: (payload) => invoke('analysis:scan', payload),
    file: (payload) => invoke('analysis:file', payload),
    files: (payload) => invoke('analysis:files', payload),
    list: (payload) => invoke('analysis:list', payload),
    get: (payload) => invoke('analysis:get', payload),
    clear: (payload) => invoke('analysis:clear', payload),
  },
  fix: {
    apply: (payload) => invoke('fix:apply', payload),
    reject: (payload) => invoke('fix:reject', payload),
    revert: (payload) => invoke('fix:revert', payload),
  },
  verify: {
    run: (payload) => invoke('verify:run', payload),
  },
  runtime: {
    ingest: (payload) => invoke('runtime:ingest', payload),
  },
  ai: {
    status: () => invoke('ai:status'),
    analyze: (payload) => invoke('ai:analyze', payload),
  },
  watcher: {
    start: (payload) => invoke('watcher:start', payload),
    stop: () => invoke('watcher:stop'),
    status: () => invoke('watcher:status'),
  },
  file: {
    preview: (payload) => invoke('file:preview', payload),
  },
  clipboard: {
    writeText: (text) => clipboard.writeText(String(text ?? '')),
  },
  events: {
    onProgress: (callback) => subscribe('analysis:progress', callback),
    onComplete: (callback) => subscribe('analysis:complete', callback),
    onUpdated: (callback) => subscribe('analysis:updated', callback),
    onError: (callback) => subscribe('analysis:error', callback),
    onWatcher: (callback) => subscribe('watcher:event', callback),
    onNavigate: (callback) => subscribe('app:navigate', callback),
    onReports: (callback) => subscribe('reports:new', callback),
    onBackground: (callback) => subscribe('background:changed', callback),
  },
});
