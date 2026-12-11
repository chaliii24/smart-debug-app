import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  IGNORED_DIRECTORIES,
  MAX_FILE_BYTES,
  MAX_PROJECT_FILES,
  isSupportedFile,
} from '../shared/constants.js';

export function normalizeForCompare(value) {
  return path.resolve(String(value)).replace(/\\/g, '/').toLowerCase();
}

export function isPathInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

export function isSameOrInside(root, target) {
  return normalizeForCompare(root) === normalizeForCompare(target) || isPathInside(root, target);
}

export function isIgnoredPath(filePath) {
  const segments = String(filePath).split(/[\\/]/);
  return segments.some((segment) => IGNORED_DIRECTORIES.has(segment));
}

export function hashContent(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

export async function readSourceFile(filePath) {
  const stat = await fsp.stat(filePath);
  if (!stat.isFile()) {
    throw new Error('Not a file.');
  }
  if (stat.size > MAX_FILE_BYTES) {
    throw new Error(`File is larger than ${Math.round(MAX_FILE_BYTES / 1024)} KB.`);
  }

  const buffer = await fsp.readFile(filePath);
  if (buffer.includes(0)) {
    throw new Error('Binary files are not supported.');
  }
  return buffer.toString('utf8');
}

export async function walkProject(root, { limit = MAX_PROJECT_FILES } = {}) {
  const files = [];
  const queue = [path.resolve(root)];

  while (queue.length > 0 && files.length < limit) {
    const directory = queue.shift();
    let entries;
    try {
      entries = await fsp.readdir(directory, { withFileTypes: true });
    } catch {
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;

      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name)) continue;
        if (entry.name.startsWith('.')) continue;
        queue.push(fullPath);
      } else if (entry.isFile() && isSupportedFile(entry.name)) {
        files.push(fullPath);
        if (files.length >= limit) break;
      }
    }
  }

  return files;
}

/**
 * List every non-ignored file in a project, not only the analyzable source extensions.
 * Used by the baseline snapshot so configuration, database and documentation files are
 * recorded together with the code.
 */
export async function walkAllProject(root, { limit = 3000 } = {}) {
  const files = [];
  const queue = [path.resolve(root)];

  while (queue.length > 0 && files.length < limit) {
    const directory = queue.shift();
    let entries;
    try {
      entries = await fsp.readdir(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name)) continue;
        if (entry.name.startsWith('.')) continue;
        queue.push(fullPath);
      } else if (entry.isFile()) {
        files.push(fullPath);
        if (files.length >= limit) break;
      }
    }
  }

  return files;
}

export async function detectCommands(root) {
  const packagePath = path.join(root, 'package.json');
  let pkg = null;
  try {
    pkg = JSON.parse(await fsp.readFile(packagePath, 'utf8'));
  } catch {
    pkg = null;
  }

  const scripts = pkg?.scripts ?? {};
  let runCommand = '';
  if (scripts.dev) runCommand = 'npm run dev';
  else if (scripts.start) runCommand = 'npm start';
  else {
    const candidates = ['src/index.js', 'index.js', 'src/main.js', 'server.js', 'app.js'];
    const found = candidates.find((candidate) => fs.existsSync(path.join(root, candidate)));
    if (found) runCommand = `node ${found}`;
  }

  let verificationCommand = '';
  if (scripts.test && !/no test specified/i.test(String(scripts.test))) {
    verificationCommand = 'npm test';
  } else if (scripts.typecheck) {
    verificationCommand = 'npm run typecheck';
  } else if (scripts.lint) {
    verificationCommand = 'npm run lint';
  }

  return {
    scripts,
    runCommand,
    verificationCommand,
    hasPackageJson: Boolean(pkg),
    projectName: pkg?.name ?? path.basename(root),
  };
}

export function assertInsideProject(projectRoot, filePath) {
  if (!isPathInside(projectRoot, filePath)) {
    throw new Error('The requested file is outside the monitored project.');
  }
  return path.resolve(filePath);
}

export async function atomicWrite(filePath, content) {
  const directory = path.dirname(filePath);
  const tempPath = path.join(
    directory,
    `.smartdebug-${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`
  );

  await fsp.writeFile(tempPath, content, 'utf8');
  try {
    await fsp.rename(tempPath, filePath);
  } catch (error) {
    await fsp.rm(tempPath, { force: true });
    throw error;
  }
}
