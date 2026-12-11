/**
 * File mutation and verification.
 *
 * A file is only written after the user explicitly applies a suggestion. Every write is
 * preceded by a timestamped backup and guarded by a content hash so a stale suggestion
 * can never overwrite newer work.
 */
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { assertInsideProject, atomicWrite, hashContent, isSameOrInside } from './project-files.js';

const MAX_OUTPUT = 200_000;
const runningChildren = new Set();

/** Stop every verification process SmartDebug started. Used when the app exits. */
export function killRunningProcesses() {
  for (const child of runningChildren) {
    try {
      if (process.platform === 'win32' && child.pid) {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      } else {
        child.kill('SIGKILL');
      }
    } catch {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }
  }
  runningChildren.clear();
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

export async function backupFile({ project, file, backupRoot }) {
  const safeFile = assertInsideProject(project.path, file);
  const relative = path.relative(project.path, safeFile);
  const destination = path.join(backupRoot, project.id, stamp(), relative);
  await fsp.mkdir(path.dirname(destination), { recursive: true });
  await fsp.copyFile(safeFile, destination);
  return destination;
}

export async function applyFix({ project, diagnostic, backupRoot }) {
  if (!diagnostic?.correctedContent || typeof diagnostic.correctedContent !== 'string') {
    return { ok: false, error: 'This suggestion does not contain corrected code.' };
  }

  let file;
  try {
    file = assertInsideProject(project.path, diagnostic.file);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }

  let current;
  try {
    current = await fsp.readFile(file, 'utf8');
  } catch (error) {
    return {
      ok: false,
      error: `Could not read the file: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  if (diagnostic.originalHash && hashContent(current) !== diagnostic.originalHash) {
    return {
      ok: false,
      error: 'The file changed after this suggestion was created. Re-scan the file and review the new suggestion.',
    };
  }

  const backupPath = await backupFile({ project, file, backupRoot });

  try {
    await atomicWrite(file, diagnostic.correctedContent);
  } catch (error) {
    return {
      ok: false,
      error: `Could not write the file: ${error instanceof Error ? error.message : String(error)}`,
      backupPath,
    };
  }

  return {
    ok: true,
    file,
    backupPath,
    appliedAt: new Date().toISOString(),
  };
}

export async function revertFix({ project, file, backupPath, backupRoot }) {
  let safeFile;
  try {
    safeFile = assertInsideProject(project.path, file);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }

  if (!backupPath || !isSameOrInside(backupRoot, backupPath)) {
    return { ok: false, error: 'The backup path is not managed by SmartDebug.' };
  }

  try {
    const backup = await fsp.readFile(backupPath, 'utf8');
    await atomicWrite(safeFile, backup);
    return { ok: true, file: safeFile, revertedAt: new Date().toISOString() };
  } catch (error) {
    return {
      ok: false,
      error: `Could not restore the backup: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

function append(current, chunk) {
  if (current.length >= MAX_OUTPUT) return current;
  const text = chunk.toString();
  return (current + text).slice(0, MAX_OUTPUT);
}

export function runVerification({ project, command, timeoutMs = 180_000 }) {
  return new Promise((resolve) => {
    const trimmed = String(command ?? '').trim();
    if (!trimmed) {
      resolve({
        passed: false,
        exitCode: null,
        command: '',
        stdout: '',
        stderr: 'No verification command is configured for this project.',
        timedOut: false,
        durationMs: 0,
      });
      return;
    }

    const startedAt = Date.now();
    let stdout = '';
    let stderr = '';
    let settled = false;

    const child = spawn(trimmed, {
      cwd: project.path,
      shell: true,
      windowsHide: true,
      env: { ...process.env, FORCE_COLOR: '0', CI: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    runningChildren.add(child);

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      runningChildren.delete(child);
      clearTimeout(timer);
      resolve({
        ...payload,
        command: trimmed,
        stdout,
        stderr,
        durationMs: Date.now() - startedAt,
      });
    };

    child.stdout.on('data', (chunk) => {
      stdout = append(stdout, chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr = append(stderr, chunk);
    });

    const timer = setTimeout(() => {
      try {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
        } else {
          child.kill('SIGKILL');
        }
      } catch {
        child.kill();
      }
      finish({
        passed: false,
        exitCode: null,
        timedOut: true,
        stderr: `${stderr}\nVerification timed out after ${Math.round(timeoutMs / 1000)} seconds.`,
      });
    }, timeoutMs);

    child.on('error', (error) => {
      finish({
        passed: false,
        exitCode: null,
        timedOut: false,
        stderr: `${stderr}\n${error.message}`,
      });
    });

    child.on('close', (code) => {
      finish({
        passed: code === 0,
        exitCode: code,
        timedOut: false,
      });
    });
  });
}
