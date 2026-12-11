/**
 * Minimal, dependency-free ZIP support.
 *
 * SmartDebug imports projects as ZIP files. The archive is read in memory, every entry is
 * validated and only regular files are written below the import folder. Nothing is sent
 * anywhere. Both "stored" and "deflate" entries are supported; encrypted archives are
 * rejected instead of being silently skipped.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { IGNORED_DIRECTORIES } from '../shared/constants.js';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX_ENTRIES = 20_000;
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const MAX_ENTRY_BYTES = 32 * 1024 * 1024;

function fail(message) {
  throw new Error(message);
}

function findEndOfCentralDirectory(buffer) {
  const minimum = Math.max(0, buffer.length - 65_557);
  for (let offset = buffer.length - 22; offset >= minimum; offset -= 1) {
    if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) return offset;
  }
  return -1;
}

/** Read the central directory of a ZIP buffer without extracting anything. */
export function readZipEntries(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) fail('The file is not a valid ZIP archive.');
  const eocd = findEndOfCentralDirectory(buffer);
  if (eocd === -1) fail('The ZIP archive has no central directory.');

  const entryCount = buffer.readUInt16LE(eocd + 10);
  if (entryCount > MAX_ENTRIES) fail(`The ZIP archive has more than ${MAX_ENTRIES} entries.`);

  let offset = buffer.readUInt32LE(eocd + 16);
  if (Number.isNaN(offset) || offset < 0 || offset >= buffer.length) {
    fail('The ZIP central directory offset is invalid.');
  }

  const entries = [];
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== CENTRAL_SIGNATURE) {
      fail('The ZIP central directory is damaged.');
    }

    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const size = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const nameStart = offset + 46;
    const nameEnd = nameStart + nameLength;
    if (nameEnd > buffer.length) fail('The ZIP central directory is damaged.');

    const name = buffer.toString('utf8', nameStart, nameEnd).replace(/\\/g, '/');
    entries.push({ name, method, flags, compressedSize, size, localOffset });

    offset = nameEnd + extraLength + commentLength;
  }

  return entries;
}

function assertSafeName(name) {
  const normalized = String(name).replace(/\\/g, '/');
  if (!normalized || normalized.endsWith('/')) return null;
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return null;
  const segments = normalized.split('/');
  if (segments.some((segment) => segment === '..' || segment === '')) return null;
  if (segments.some((segment) => segment.startsWith('.') && segment !== '.')) return null;
  if (segments.some((segment) => IGNORED_DIRECTORIES.has(segment))) return null;
  if (segments.includes('__MACOSX')) return null;
  return segments.join('/');
}

function entryData(buffer, entry) {
  if (entry.flags & 0x1) fail('Encrypted ZIP archives are not supported.');
  const offset = entry.localOffset;
  if (offset + 30 > buffer.length || buffer.readUInt32LE(offset) !== LOCAL_SIGNATURE) {
    fail(`The ZIP entry "${entry.name}" is damaged.`);
  }
  const nameLength = buffer.readUInt16LE(offset + 26);
  const extraLength = buffer.readUInt16LE(offset + 28);
  const start = offset + 30 + nameLength + extraLength;
  const end = start + entry.compressedSize;
  if (end > buffer.length) fail(`The ZIP entry "${entry.name}" is truncated.`);

  const raw = buffer.subarray(start, end);
  if (entry.method === 0) return raw;
  if (entry.method === 8) {
    try {
      return zlib.inflateRawSync(raw);
    } catch {
      fail(`The ZIP entry "${entry.name}" could not be decompressed.`);
    }
  }
  return fail(`The ZIP entry "${entry.name}" uses an unsupported compression method.`);
}

/**
 * Extract a ZIP buffer into a folder. Ignored directories (node_modules, .git, build output,
 * caches) are skipped so the baseline only contains real project files.
 */
export async function extractZip(buffer, destination, { maxEntries = MAX_ENTRIES } = {}) {
  const entries = readZipEntries(buffer);
  const root = path.resolve(destination);
  await fsp.mkdir(root, { recursive: true });

  const extracted = [];
  let skipped = 0;
  let totalBytes = 0;

  for (const entry of entries) {
    const safeName = assertSafeName(entry.name);
    if (!safeName) {
      skipped += 1;
      continue;
    }
    if (extracted.length >= maxEntries) fail(`The ZIP archive has more than ${maxEntries} project files.`);
    if (entry.size > MAX_ENTRY_BYTES) {
      skipped += 1;
      continue;
    }

    let data;
    try {
      data = entryData(buffer, entry);
    } catch {
      skipped += 1;
      continue;
    }
    totalBytes += data.length;
    if (totalBytes > MAX_TOTAL_BYTES) fail('The ZIP archive is larger than the 512 MB import limit.');

    const target = path.resolve(root, ...safeName.split('/'));
    if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
      skipped += 1;
      continue;
    }

    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, data);
    extracted.push({ path: safeName, size: data.length });
  }

  return { files: extracted, skipped, totalBytes, destination: root };
}

/**
 * Build a small ZIP buffer. Used by the test suite so importing does not depend on an
 * external archiver being installed. Entries are stored without compression.
 */
export function createZipBuffer(files) {
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const file of files) {
    const name = Buffer.from(String(file.path).replace(/\\/g, '/'), 'utf8');
    const data = Buffer.isBuffer(file.content) ? file.content : Buffer.from(String(file.content ?? ''), 'utf8');
    const crc = zlib.crc32 ? zlib.crc32(data) : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL_SIGNATURE, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    chunks.push(local, name, data);

    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(CENTRAL_SIGNATURE, 0);
    directory.writeUInt16LE(20, 4);
    directory.writeUInt16LE(20, 6);
    directory.writeUInt16LE(0x0800, 8);
    directory.writeUInt16LE(0, 10);
    directory.writeUInt16LE(0, 12);
    directory.writeUInt16LE(0, 14);
    directory.writeUInt32LE(crc, 16);
    directory.writeUInt32LE(data.length, 20);
    directory.writeUInt32LE(data.length, 24);
    directory.writeUInt16LE(name.length, 28);
    directory.writeUInt16LE(0, 30);
    directory.writeUInt16LE(0, 32);
    directory.writeUInt16LE(0, 34);
    directory.writeUInt16LE(0, 36);
    directory.writeUInt32LE(0, 38);
    directory.writeUInt32LE(offset, 42);
    central.push(directory, name);

    offset += local.length + name.length + data.length;
  }

  const centralBuffer = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD_SIGNATURE, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...chunks, centralBuffer, end]);
}
