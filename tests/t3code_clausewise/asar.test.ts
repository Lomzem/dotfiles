import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AsarError, digest, extract, readArchive } from '../../dot_local/lib/t3code_clausewise/asar.ts';
import { useTempDirs, nonRegular, writeAsar, writeRawAsar } from './fixtures.ts';

const tempDir = useTempDirs();

const CLIENT = 'apps/server/dist/client';

describe('extract', () => {
  test('writes the chosen subtree as regular files with their bytes and modes', () => {
    const dir = tempDir();
    const asar = join(dir, 'app.asar');
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255]);
    writeAsar(asar, {
      'package.json': '{}',
      apps: {
        server: {
          dist: {
            client: {
              'index.html': '<html></html>',
              assets: { 'app.js': 'console.log(1)', 'logo.png': png },
              tool: { raw: { executable: true }, data: '#!/bin/sh\n' }
            },
            'server.mjs': 'export {}'
          }
        }
      }
    });
    const dest = join(dir, 'client');

    extract(readArchive(asar), CLIENT, dest);

    expect(readFileSync(join(dest, 'index.html'), 'utf8')).toBe('<html></html>');
    expect(readFileSync(join(dest, 'assets/app.js'), 'utf8')).toBe('console.log(1)');
    expect(new Uint8Array(readFileSync(join(dest, 'assets/logo.png')))).toEqual(png);
    expect(statSync(join(dest, 'tool')).mode & 0o111).not.toBe(0);
    expect(statSync(join(dest, 'index.html')).mode & 0o111).toBe(0);
    expect(existsSync(join(dest, 'server.mjs'))).toBe(false);
    expect(nonRegular(dest)).toEqual([]);
  });

  test('copies link targets as regular files instead of creating symlinks', () => {
    const dir = tempDir();
    const asar = join(dir, 'app.asar');
    writeAsar(asar, {
      shared: { 'lib.js': 'export const shared = 1' },
      client: {
        'index.html': '<html></html>',
        'lib.js': { raw: { link: 'shared/lib.js' } },
        vendor: { raw: { link: 'shared' } }
      }
    });
    const dest = join(dir, 'out');

    extract(readArchive(asar), 'client', dest);

    expect(readFileSync(join(dest, 'lib.js'), 'utf8')).toBe('export const shared = 1');
    expect(readFileSync(join(dest, 'vendor/lib.js'), 'utf8')).toBe('export const shared = 1');
    expect(nonRegular(dest)).toEqual([]);
  });

  test('reads unpacked files from the .unpacked directory', () => {
    const dir = tempDir();
    const asar = join(dir, 'app.asar');
    writeAsar(asar, { client: { 'native.node': { raw: { size: 6, unpacked: true } } } });
    mkdirSync(join(dir, 'app.asar.unpacked/client'), { recursive: true });
    writeFileSync(join(dir, 'app.asar.unpacked/client/native.node'), 'binary');
    const dest = join(dir, 'out');

    extract(readArchive(asar), 'client', dest);

    expect(readFileSync(join(dest, 'native.node'), 'utf8')).toBe('binary');
  });

  test.each([
    ['a parent-directory name', { client: { '..': { 'escape.txt': 'x' } } }],
    ['a name with a separator', { client: { '../escape.txt': 'x' } }],
    ['a link out of the archive', { client: { 'escape.txt': { raw: { link: '../escape.txt' } } } }]
  ])('rejects %s and writes nothing outside the destination', (_, tree) => {
    const dir = tempDir();
    const asar = join(dir, 'app.asar');
    writeAsar(asar, tree);
    const dest = join(dir, 'nested', 'out');
    mkdirSync(join(dir, 'nested'), { recursive: true });

    expect(() => extract(readArchive(asar), 'client', dest)).toThrow(AsarError);
    expect(readdirSync(dir).sort()).toEqual(['app.asar', 'nested']);
    expect(existsSync(join(dir, 'nested', 'escape.txt'))).toBe(false);
  });

  test.each([
    ['a null file tree', { files: null }],
    ['a null directory', { files: { client: { files: null } } }],
    ['a null entry', { files: { client: { files: { 'index.html': null } } } }],
    ['a link that is not a string', { files: { client: { files: { 'index.html': { link: 7 } } } } }],
    [
      'a link cycle',
      { files: { client: { files: { a: { link: 'client/b' }, b: { link: 'client/a' } } } } }
    ]
  ])('rejects a header with %s as an archive error', (_, header) => {
    const dir = tempDir();
    const asar = join(dir, 'app.asar');
    writeRawAsar(asar, header);

    expect(() => extract(readArchive(asar), 'client', join(dir, 'out'))).toThrow(AsarError);
  });

  test('rejects a file that is not an ASAR archive', () => {
    const dir = tempDir();
    const path = join(dir, 'not.asar');
    writeFileSync(path, 'just some text that is long enough');
    expect(() => readArchive(path)).toThrow(AsarError);
  });

  const prefix = (headerPickleSize: number, jsonLength: number): Buffer => {
    const bytes = Buffer.alloc(16);
    bytes.writeUInt32LE(4, 0);
    bytes.writeUInt32LE(headerPickleSize, 4);
    bytes.writeUInt32LE(headerPickleSize - 4, 8);
    bytes.writeUInt32LE(jsonLength, 12);
    return bytes;
  };
  test.each([
    ['is shorter than the size pickle', Buffer.from([4, 0, 0, 0, 8, 0, 0, 0])],
    ['has a JSON length past its header pickle', Buffer.concat([prefix(8, 100), Buffer.alloc(100, 0x20)])],
    ['has a header pickle past the end of the file', Buffer.concat([prefix(1000, 2), Buffer.from('{}')])]
  ])('rejects an archive that %s', (_, bytes) => {
    const path = join(tempDir(), 'app.asar');
    writeFileSync(path, bytes);
    expect(() => readArchive(path)).toThrow(AsarError);
  });

  test.each([
    ['a file whose bytes end early', { 'a.txt': { size: 10, offset: '0' } }],
    ['a file at an offset past any safe position', { 'a.txt': { size: 1, offset: '99999999999999999999' } }],
    ['an unpacked file missing from the .unpacked directory', { 'native.node': { size: 6, unpacked: true } }]
  ])('rejects %s as an archive error in extract and digest', (_, files) => {
    const dir = tempDir();
    const asar = join(dir, 'app.asar');
    writeRawAsar(asar, { files: { client: { files } } }, [Buffer.from('abc')]);
    const archive = readArchive(asar);

    expect(() => extract(archive, 'client', join(dir, 'out'))).toThrow(AsarError);
    expect(() => digest(archive, 'client')).toThrow(AsarError);
  });

  test('rejects an archive replaced after its header was read, as a package upgrade does', () => {
    const dir = tempDir();
    const asar = join(dir, 'app.asar');
    writeAsar(asar, { client: { 'index.html': '<html>old</html>' } });
    const archive = readArchive(asar);
    writeAsar(join(dir, 'new.asar'), { client: { 'index.html': '<html>new, longer</html>' } });
    renameSync(join(dir, 'new.asar'), asar);

    expect(() => extract(archive, 'client', join(dir, 'out'))).toThrow(AsarError);
    expect(() => digest(archive, 'client')).toThrow(AsarError);
  });
});

describe('digest', () => {
  const TREE = {
    'package.json': '{}',
    client: { 'index.html': '<html></html>', assets: { 'app.js': 'console.log(1)' } },
    server: { 'main.mjs': 'export const port = 1;' }
  };
  const digestOf = (tree: Parameters<typeof writeAsar>[1]): string => {
    const asar = join(tempDir(), 'app.asar');
    writeAsar(asar, tree);
    return digest(readArchive(asar), 'client');
  };

  test('changes when a client file changes, even at the same size', () => {
    const changed = { ...TREE, client: { ...TREE.client, assets: { 'app.js': 'console.log(2)' } } };
    expect(digestOf(changed)).not.toBe(digestOf(TREE));
  });

  test('ignores a same-size change to a file outside the client', () => {
    const changed = { ...TREE, server: { 'main.mjs': 'export const port = 2;' } };
    expect(digestOf(changed)).toBe(digestOf(TREE));
  });
});
