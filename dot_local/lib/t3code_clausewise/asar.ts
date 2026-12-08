// Electron ASAR reader. Extracts a subtree of an archive as regular files.
//
// Layout: a Chromium pickle holding the JSON header, then the file bytes.
//   u32 4 | u32 headerPickleSize | u32 payloadSize | u32 jsonLength | json
// File data starts at 8 + headerPickleSize. Offsets are decimal strings.
// Unpacked files live beside the archive in `<archive>.unpacked/`.

import {
  chmodSync,
  closeSync,
  fstatSync,
  mkdirSync,
  openSync,
  readSync,
  type Stats,
  writeSync
} from 'node:fs';
import { join, posix } from 'node:path';

type FileEntry = {
  readonly size: number;
  readonly offset?: string;
  readonly unpacked?: boolean;
  readonly executable?: boolean;
};
type LinkEntry = { readonly link: string };
/** Children stay unknown until `asEntry` narrows each one. */
type DirEntry = { readonly files: Readonly<Record<string, unknown>> };
type Entry = FileEntry | LinkEntry | DirEntry;

export class AsarError extends Error {
  override name = 'AsarError';
}

export type Archive = {
  readonly path: string;
  /** The header JSON bytes as stored in the archive. */
  readonly header: Buffer;
  readonly root: DirEntry;
  readonly dataOffset: number;
  /** The file the header came from; a package upgrade renames a new one in. */
  readonly identity: string;
};

export type ExtractResult = { readonly files: number; readonly bytes: number };

const isDir = (entry: Entry): entry is DirEntry => 'files' in entry;
const isLink = (entry: Entry): entry is LinkEntry => 'link' in entry;

// The header is untrusted JSON: narrow each entry before reading it.
const asEntry = (value: unknown, where: string): Entry => {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new AsarError(`${where || '/'} is not an archive entry`);
  if ('files' in value) {
    const { files } = value;
    if (typeof files !== 'object' || files === null || Array.isArray(files))
      throw new AsarError(`${where || '/'} has an invalid file list`);
    return { files: files as Record<string, unknown> };
  }
  if ('link' in value) {
    if (typeof value.link !== 'string') throw new AsarError(`${where} has an invalid link`);
    return { link: value.link };
  }
  return value as FileEntry;
};

const readExact = (fd: number, length: number, position: number): Buffer => {
  const buffer = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const read = readSync(fd, buffer, done, length - done, position + done);
    if (read === 0) throw new AsarError('archive ends inside its header');
    done += read;
  }
  return buffer;
};

const identityOf = (stats: Stats): string =>
  `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeMs}`;

export const readArchive = (path: string): Archive => {
  const fd = openSync(path, 'r');
  try {
    const stats = fstatSync(fd);
    const size = stats.size;
    if (size < 16) throw new AsarError(`${path} is too small to be an ASAR archive`);
    const prefix = readExact(fd, 16, 0);
    if (prefix.readUInt32LE(0) !== 4) throw new AsarError(`${path} has no ASAR size pickle`);
    const headerPickleSize = prefix.readUInt32LE(4);
    const jsonLength = prefix.readUInt32LE(12);
    if (16 + jsonLength > 8 + headerPickleSize || 8 + headerPickleSize > size)
      throw new AsarError(`${path} has an inconsistent ASAR header`);
    const header = readExact(fd, jsonLength, 16);
    let parsed: unknown;
    try {
      parsed = JSON.parse(header.toString('utf8'));
    } catch (cause) {
      throw new AsarError(`${path} has an unreadable ASAR header: ${String(cause)}`);
    }
    const root = asEntry(parsed, '');
    if (!isDir(root)) throw new AsarError(`${path} header has no file tree`);
    return { path, header, root, dataOffset: 8 + headerPickleSize, identity: identityOf(stats) };
  } finally {
    closeSync(fd);
  }
};

// Names come from the archive, so they are untrusted: one plain path segment.
const checkName = (name: string): void => {
  if (
    name === '' ||
    name === '.' ||
    name === '..' ||
    name.includes('/') ||
    name.includes('\\') ||
    name.includes('\0')
  )
    throw new AsarError(`unsafe entry name ${JSON.stringify(name)}`);
};

const splitArchivePath = (archivePath: string): string[] => {
  const normalized = posix.normalize(archivePath.replace(/^\/+/u, ''));
  if (normalized === '.' || normalized === '') return [];
  if (normalized === '..' || normalized.startsWith('../') || posix.isAbsolute(normalized))
    throw new AsarError(`path ${JSON.stringify(archivePath)} leaves the archive`);
  return normalized.split('/');
};

const lookup = (archive: Archive, archivePath: string): Entry => {
  let node: Entry = archive.root;
  for (const segment of splitArchivePath(archivePath)) {
    checkName(segment);
    if (!isDir(node) || !Object.hasOwn(node.files, segment))
      throw new AsarError(`${archivePath} is not in ${archive.path}`);
    node = asEntry(node.files[segment], archivePath);
  }
  return node;
};

const CHUNK = 1 << 20;
const MAX_LINK_HOPS = 32;

type Visitor = {
  dir(relative: string): void;
  file(entry: FileEntry, from: string, relative: string): void;
};

// Visits `archivePath` and everything under it, with links resolved to their
// targets; `relative` is the path below `archivePath`, '' for itself.
const walk = (archive: Archive, archivePath: string, visit: Visitor): void => {
  const step = (entry: Entry, from: string, relative: string, hops: number): void => {
    if (isLink(entry)) {
      if (hops >= MAX_LINK_HOPS) throw new AsarError(`${from} has a link cycle`);
      const target = posix.normalize(entry.link);
      step(lookup(archive, target), target, relative, hops + 1);
    } else if (isDir(entry)) {
      visit.dir(relative);
      for (const [name, child] of Object.entries(entry.files)) {
        checkName(name);
        const path = posix.join(from, name);
        step(asEntry(child, path), path, relative === '' ? name : `${relative}/${name}`, hops);
      }
    } else {
      visit.file(entry, from, relative);
    }
  };
  step(lookup(archive, archivePath), posix.normalize(archivePath), '', 0);
};

// Streams one file's bytes, packed or unpacked, to `sink` in chunks.
const readFile = (
  archive: Archive,
  fd: number,
  buffer: Buffer,
  entry: FileEntry,
  from: string,
  sink: (chunk: Buffer) => void
): void => {
  if (entry.unpacked) {
    const path = join(`${archive.path}.unpacked`, ...splitArchivePath(from));
    let unpacked: number;
    try {
      unpacked = openSync(path, 'r');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      throw new AsarError(`${from} is unpacked, but ${path} does not exist`);
    }
    try {
      for (let read; (read = readSync(unpacked, buffer, 0, CHUNK, null)) > 0;)
        sink(buffer.subarray(0, read));
    } finally {
      closeSync(unpacked);
    }
    return;
  }
  if (entry.offset === undefined || !/^\d+$/u.test(entry.offset))
    throw new AsarError(`${from} has no valid offset`);
  if (!Number.isSafeInteger(entry.size) || entry.size < 0)
    throw new AsarError(`${from} has no valid size`);
  const start = archive.dataOffset + Number(entry.offset);
  if (!Number.isSafeInteger(start)) throw new AsarError(`${from} has no valid offset`);
  let done = 0;
  while (done < entry.size) {
    const want = Math.min(CHUNK, entry.size - done);
    const read = readSync(fd, buffer, 0, want, start + done);
    if (read === 0) throw new AsarError(`${from} is truncated`);
    sink(buffer.subarray(0, read));
    done += read;
  }
};

const withArchive = <T>(archive: Archive, use: (fd: number, buffer: Buffer) => T): T => {
  const fd = openSync(archive.path, 'r');
  try {
    if (identityOf(fstatSync(fd)) !== archive.identity)
      throw new AsarError(`${archive.path} changed after its header was read`);
    return use(fd, Buffer.alloc(CHUNK));
  } finally {
    closeSync(fd);
  }
};

/**
 * Extracts `archivePath` (a directory or file inside the archive) to `dest`.
 * Every output is a regular file or directory: links inside the archive are
 * resolved to their targets and copied, so nothing points outside `dest`.
 */
export const extract = (archive: Archive, archivePath: string, dest: string): ExtractResult => {
  let files = 0;
  let bytes = 0;
  withArchive(archive, (fd, buffer) =>
    walk(archive, archivePath, {
      dir: (relative) => mkdirSync(join(dest, relative), { recursive: true }),
      file: (entry, from, relative) => {
        const to = join(dest, relative);
        const out = openSync(to, 'w');
        try {
          readFile(archive, fd, buffer, entry, from, (chunk) => {
            writeSync(out, chunk);
            bytes += chunk.length;
          });
        } finally {
          closeSync(out);
        }
        if (entry.executable) chmodSync(to, 0o755);
        files += 1;
      }
    })
  );
  return { files, bytes };
};

/**
 * SHA-256 over the archive header and the bytes under `archivePath`: it
 * changes whenever anything extract would write changes, without reading the
 * rest of the archive.
 */
export const digest = (archive: Archive, archivePath: string): string => {
  const hasher = new Bun.CryptoHasher('sha256');
  hasher.update(`${archive.header.length}\0`);
  hasher.update(archive.header);
  withArchive(archive, (fd, buffer) =>
    walk(archive, archivePath, {
      dir: (relative) => hasher.update(`d\0${relative}\0`),
      file: (entry, from, relative) => {
        hasher.update(`f\0${relative}\0`);
        let size = 0;
        readFile(archive, fd, buffer, entry, from, (chunk) => {
          hasher.update(chunk);
          size += chunk.length;
        });
        hasher.update(`\0${size}\0`);
      }
    })
  );
  return hasher.digest('hex');
};
