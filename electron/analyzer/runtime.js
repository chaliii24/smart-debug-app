/**
 * Runtime error ingestion.
 *
 * SmartDebug cannot attach a debugger to an arbitrary VS Code workspace, so runtime
 * errors are captured from text the developer already has: the browser console, the
 * terminal running the dev server, or a crash report. Stack frames are resolved back to
 * files inside the monitored project and become normal diagnostics.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isPathInside } from '../project-files.js';

const ERROR_HEADER =
  /^(?:Uncaught\s+)?(?:\(in promise\)\s+)?([A-Za-z_$][\w$]*(?:Error|Exception)|Error|DOMException|AggregateError)\s*:\s*(.*)$/;

const FRAME_PATTERNS = [
  /^\s*at\s+(?:async\s+)?(?:[^(]*?\s+\()?(.+?):(\d+):(\d+)\)?\s*$/,
  /^\s*at\s+(.+?):(\d+):(\d+)\s*$/,
  /^\s*(?:[^@\s]+@)?(.+?):(\d+):(\d+)\s*$/,
];

function cleanFramePath(raw) {
  let value = String(raw).trim();
  if (value.startsWith('file://')) {
    try {
      value = decodeURIComponent(new URL(value).pathname);
    } catch {
      value = value.replace(/^file:\/\/\/?/, '');
    }
  }
  value = value.replace(/^webpack-internal:\/\/\//, '');
  value = value.replace(/^webpack:\/\/\//, '');
  value = value.replace(/^vite:\/\//, '');
  value = value.replace(/^\(|\)$/g, '');
  return value;
}

function fromUrl(value) {
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    return decodeURIComponent(url.pathname).replace(/^\/([A-Za-z]:)/, '$1');
  } catch {
    return null;
  }
}

function resolveFramePath(raw, projectRoot) {
  let value = cleanFramePath(raw);
  if (!value) return null;

  const urlPath = fromUrl(value);
  if (urlPath) value = urlPath;

  value = value.replace(/[?#].*$/, '');
  if (!value || value.startsWith('node:') || value.startsWith('internal/')) return null;

  if (/^[A-Za-z]:[\\/]/.test(value) || path.isAbsolute(value)) {
    const absolute = path.normalize(value);
    return fs.existsSync(absolute) && isPathInside(projectRoot, absolute) ? absolute : null;
  }

  const relative = value.replace(/^\.\//, '').replace(/^~?\//, '');
  const candidates = [
    path.resolve(projectRoot, relative),
    path.resolve(projectRoot, 'src', relative),
    path.resolve(projectRoot, 'public', relative),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile() && isPathInside(projectRoot, candidate)) {
      return candidate;
    }
  }

  return null;
}

function parseFrame(line, projectRoot) {
  for (const pattern of FRAME_PATTERNS) {
    const match = pattern.exec(line);
    if (!match) continue;
    const file = resolveFramePath(match[1], projectRoot);
    if (!file) continue;
    return {
      file,
      line: Number(match[2]) || 1,
      column: Number(match[3]) || 1,
    };
  }
  return null;
}

/**
 * @param {string} text raw console/terminal output
 * @param {string} projectRoot monitored project
 */
export function parseRuntimeLog(text, projectRoot) {
  const lines = String(text ?? '').split(/\r?\n/);
  const errors = [];
  let current = null;
  let ignoredFrames = 0;

  const push = () => {
    if (current && current.frames.length > 0) errors.push(current);
    current = null;
  };

  for (const line of lines) {
    const header = ERROR_HEADER.exec(line.trim());
    if (header) {
      push();
      current = {
        name: header[1],
        message: header[2] || header[1],
        frames: [],
        raw: [line],
      };
      continue;
    }

    const frame = parseFrame(line, projectRoot);
    if (frame) {
      if (!current) {
        current = {
          name: 'RuntimeError',
          message: 'Runtime error reported in the console',
          frames: [],
          raw: [],
        };
      }
      current.frames.push(frame);
      current.raw.push(line);
      continue;
    }

    if (/^\s*at\s+/.test(line)) {
      ignoredFrames += 1;
      if (current) current.raw.push(line);
      continue;
    }

    if (line.trim() === '' || /^\s{2,}/.test(line)) {
      if (current) current.raw.push(line);
      continue;
    }

    if (current) {
      current.raw.push(line);
    }
  }

  push();

  return {
    errors: errors.map((error) => {
      const frame = error.frames[0];
      return {
        name: error.name,
        message: error.message,
        file: frame.file,
        line: frame.line,
        column: frame.column,
        stack: error.raw.join('\n').trim(),
        frameCount: error.frames.length,
      };
    }),
    ignoredFrames,
  };
}
