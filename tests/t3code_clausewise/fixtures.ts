// Shared fixtures: disposable directories, ASAR archives, and the sync CLI.

import { afterAll } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const SOURCE = join(import.meta.dir, '../../dot_local/lib/t3code_clausewise');
export const SYNC = join(SOURCE, 'sync.ts');
export const CLAUSEWISE = process.env.CLAUSEWISE_DIR ?? '/home/lomzem/proj/clausewise';
export const REAL_ASAR = '/opt/t3code-nightly-bin/resources/app.asar';

/**
 * Returns a factory for disposable directories that are removed after the
 * calling test file. Call it at the top level of each test file.
 */
export const useTempDirs = (): (() => string) => {
  const made: string[] = [];
  afterAll(() => {
    for (const dir of made) rmSync(dir, { recursive: true, force: true });
  });
  return () => {
    const dir = mkdtempSync(join(tmpdir(), 't3code-clausewise-test-'));
    made.push(dir);
    return dir;
  };
};

/** A tree node: file contents, a nested tree, or a raw header entry. */
export type Tree = { [name: string]: string | Uint8Array | Tree | RawEntry };
export type RawEntry = { readonly raw: Record<string, unknown>; readonly data?: string };

const isRaw = (value: unknown): value is RawEntry =>
  typeof value === 'object' && value !== null && 'raw' in value;

/** Writes an archive with `header` as its JSON header, followed by `data`. */
export const writeRawAsar = (path: string, header: unknown, data: readonly Buffer[] = []): void => {
  const json = Buffer.from(JSON.stringify(header));
  const padded = Math.ceil(json.length / 4) * 4;
  const headerPickle = Buffer.alloc(8 + padded);
  headerPickle.writeUInt32LE(4 + padded, 0);
  headerPickle.writeUInt32LE(json.length, 4);
  json.copy(headerPickle, 8);
  const sizePickle = Buffer.alloc(8);
  sizePickle.writeUInt32LE(4, 0);
  sizePickle.writeUInt32LE(headerPickle.length, 4);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Buffer.concat([sizePickle, headerPickle, ...data]));
};

/** Writes an Electron ASAR archive in the format `@electron/asar` produces. */
export const writeAsar = (path: string, tree: Tree): void => {
  const chunks: Buffer[] = [];
  let offset = 0;
  const push = (data: string | Uint8Array): Record<string, unknown> => {
    const bytes = Buffer.from(data);
    const entry = { size: bytes.length, offset: String(offset) };
    chunks.push(bytes);
    offset += bytes.length;
    return entry;
  };
  const header = (node: Tree): Record<string, unknown> => {
    const files: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(node)) {
      if (isRaw(value)) files[name] = { ...(value.data === undefined ? {} : push(value.data)), ...value.raw };
      else if (typeof value === 'string' || value instanceof Uint8Array) files[name] = push(value);
      else files[name] = header(value);
    }
    return { files };
  };
  writeRawAsar(path, header(tree), chunks);
};

export const INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <script type="module" crossorigin src="/assets/index-test.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>
`;

/** A T3 Code-shaped archive whose client is the given tree. */
export const writeClientAsar = (path: string, client: Tree): void =>
  writeAsar(path, {
    'package.json': '{"name":"t3code"}',
    apps: {
      desktop: { 'main.cjs': 'module.exports = {}' },
      server: { dist: { client, 'index.mjs': 'export {}' } }
    }
  });

/** Every path under `root` that is not a directory or regular file. */
export const nonRegular = (root: string): string[] => {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (!entry.isFile()) found.push(path);
    }
  };
  walk(root);
  return found;
};

export type Run = { readonly code: number; readonly stdout: string; readonly stderr: string };

export const runSync = (args: readonly string[], script = SYNC): Run => {
  const result = Bun.spawnSync(['bun', script, ...args], { stdout: 'pipe', stderr: 'pipe' });
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString()
  };
};

/** CLI arguments that keep a run inside `dir`. */
export const isolated = (dir: string, asar: string, clausewise = CLAUSEWISE): string[] => [
  '--asar',
  asar,
  '--clausewise-dir',
  clausewise,
  '--out-dir',
  join(dir, 'out'),
  '--settings',
  join(dir, 'desktop-settings.json')
];

/** Text the stub Clausewise layout rejects, as a real layout failure would. */
export const UNLAYABLE = 'UNLAYABLE';

/** A minimal Clausewise checkout: the two modules the overlay imports. */
export const writeStubClausewise = (dir: string): void => {
  const files = {
    'src/lib/layout/index.ts': `export const layoutParagraph = (text: string) => {
  if (text.includes('${UNLAYABLE}')) throw new Error('stub layout failure');
  return [{ depth: 0, startsSentence: true, continues: false,
    tokens: text.split(' ').map((word) => ({ text: word, role: 'other', spaceAfter: true })) }];
};
`,
    'src/lib/reader/measure.ts': `export const SAMPLE = 'sample text';
export const fitOptions = () => ({ maxChars: 40, indentWidth: 2 });
`
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
};
