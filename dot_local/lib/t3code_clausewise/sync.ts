// Builds the T3 Code + Clausewise frontend and points T3 Code's desktop app
// at it through the `customFrontend` desktop setting.
//
// The run converges: fingerprints of the archive client and of the overlay
// inputs decide whether work is needed, output is staged beside the live
// directory and renamed into place, and leftovers from a crashed run are
// restored or removed under the lock. When the overlay does not build, the
// plain client still replaces a frontend from an older archive, so T3 Code
// never pairs a new backend with an old frontend.

import { parseArgs } from 'node:util';
import {
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import type { BunPlugin } from 'bun';
import { dlopen, FFIType } from 'bun:ffi';
import { type Archive, AsarError, digest, extract, readArchive } from './asar.ts';
import { injectOverlay, OVERLAY_CSS_FILE, OVERLAY_JS_FILE } from './html-inject.ts';

const HERE = import.meta.dir;
const CLIENT_PATH = 'apps/server/dist/client';
const STATE_VERSION = 2;
const EXIT_SYNC_NEEDED = 1;
const EXIT_INPUT = 2;
const EXIT_BUSY = 75;
const LOCK_EX = 2;
const LOCK_NB = 4;

type Config = {
  readonly asar: string;
  readonly clausewiseDir: string;
  readonly outDir: string;
  readonly settings: string;
};
type Command = 'sync' | 'check' | 'status' | 'enable' | 'disable';
type State = {
  readonly version: number;
  readonly archiveFingerprint: string;
  /** Null when the overlay inputs could not be read. */
  readonly overlayFingerprint: string | null;
  /** False when OUT/frontend is the plain client because the overlay failed. */
  readonly overlay: boolean;
  readonly asar: string;
  readonly clausewiseDir: string;
  readonly files: number;
  readonly overlayBytes: number;
  readonly syncedAt: string;
};

class UsageError extends Error {}
/** The invocation names an input that cannot be used, such as a missing archive. */
class InputError extends Error {}
class SyncError extends Error {}
class BusyError extends Error {}
/** The overlay failed; OUT/frontend holds a client that matches the archive. */
class OverlayError extends Error {}

const USAGE = `usage: t3code-clausewise-sync [--force] [--check | --status | --enable | --disable]
       [--asar PATH] [--clausewise-dir DIR] [--out-dir DIR] [--settings FILE]

  (default)   build OUT/frontend when its inputs changed
  --force     rebuild even when the fingerprint matches
  --check     exit 0 when OUT/frontend is current with the overlay, 1 when a
              sync is needed, 2 on a usage error or an unusable input
  --status    print the frontend and desktop-settings state as JSON
  --enable    sync, then set customFrontend.directory in desktop settings
  --disable   remove customFrontend from desktop settings
Exit 1 also means the overlay failed to build; OUT/frontend then holds the
plain T3 Code client of the current archive. Exit 75: another sync runs.
T3 Code rewrites desktop settings from memory; run --enable/--disable while it is stopped.
A sync while T3 Code runs reloads its frontend. After a t3code-nightly-bin
upgrade, restart T3 Code instead: the running backend is still the old one.`;

const parse = (argv: readonly string[]): { command: Command; force: boolean; config: Config } => {
  const home = homedir();
  let values;
  try {
    ({ values } = parseArgs({
      args: [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        force: { type: 'boolean' },
        check: { type: 'boolean' },
        status: { type: 'boolean' },
        enable: { type: 'boolean' },
        disable: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        asar: { type: 'string' },
        'clausewise-dir': { type: 'string' },
        'out-dir': { type: 'string' },
        settings: { type: 'string' }
      }
    }));
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  if (values.help) throw new UsageError('');
  const modes = (['check', 'status', 'enable', 'disable'] as const).filter((mode) => values[mode]);
  if (modes.length > 1) throw new UsageError(`choose one of --${modes.join(', --')}`);
  return {
    command: modes[0] ?? 'sync',
    force: values.force === true,
    config: {
      asar: resolve(values.asar ?? '/opt/t3code-nightly-bin/resources/app.asar'),
      clausewiseDir: resolve(values['clausewise-dir'] ?? join(home, 'proj/clausewise')),
      outDir: resolve(values['out-dir'] ?? join(home, '.local/share/t3code-clausewise')),
      settings: resolve(values.settings ?? join(home, '.t3/userdata/desktop-settings.json'))
    }
  };
};

const frontendDir = (config: Config): string => join(config.outDir, 'frontend');
const statePath = (config: Config): string => join(config.outDir, '.sync-state.json');

const listFiles = (dir: string, keep: (path: string) => boolean): string[] => {
  const out: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && keep(path)) out.push(path);
    }
  };
  walk(dir);
  return out.sort();
};

const layoutEntry = (config: Config): string => join(config.clausewiseDir, 'src/lib/layout/index.ts');
const measureEntry = (config: Config): string =>
  join(config.clausewiseDir, 'src/lib/reader/measure.ts');

const openArchive = (config: Config): Archive => {
  if (!existsSync(config.asar)) throw new InputError(`no T3 Code archive at ${config.asar}`);
  try {
    return readArchive(config.asar);
  } catch (error) {
    if (error instanceof AsarError) throw new InputError(error.message);
    throw error;
  }
};

const isSource = (path: string): boolean =>
  /\.(ts|css)$/u.test(path) && !/\.(test|verify)\.ts$/u.test(path);

/** SHA-256 over the archive header and the client subtree extract writes. */
const archiveFingerprint = (archive: Archive): string => digest(archive, CLIENT_PATH);

/** SHA-256 over the overlay sources and the Clausewise inputs; throws when one is missing. */
const overlayFingerprint = (config: Config): string => {
  const hasher = new Bun.CryptoHasher('sha256');
  const add = (label: string, data: string | Uint8Array): void => {
    hasher.update(`${label}\0${data.length}\0`);
    hasher.update(data);
  };
  hasher.update(`t3code-clausewise:${STATE_VERSION}\0bun:${Bun.version}\0`);
  for (const path of listFiles(HERE, isSource)) add(relative(HERE, path), readFileSync(path));
  const clausewise = [
    ...listFiles(join(config.clausewiseDir, 'src/lib/layout'), isSource),
    measureEntry(config),
    ...['package.json', 'bun.lock']
      .map((name) => join(config.clausewiseDir, name))
      .filter((path) => existsSync(path))
  ];
  for (const path of clausewise) add(relative(config.clausewiseDir, path), readFileSync(path));
  return hasher.digest('hex');
};

const tryOverlayFingerprint = (config: Config): string | Error => {
  try {
    return overlayFingerprint(config);
  } catch (error) {
    return error as Error;
  }
};

const readState = (config: Config): State | null => {
  try {
    const state = JSON.parse(readFileSync(statePath(config), 'utf8')) as State;
    return state.version === STATE_VERSION ? state : null;
  } catch {
    return null;
  }
};

const isRegularFile = (path: string): boolean => {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
};

/** The live frontend has its entry files as regular files with the overlay injected. */
const isComplete = (config: Config): boolean => {
  const dir = frontendDir(config);
  const entries = ['index.html', OVERLAY_JS_FILE, OVERLAY_CSS_FILE];
  if (!entries.every((name) => isRegularFile(join(dir, name)))) return false;
  const index = readFileSync(join(dir, 'index.html'), 'utf8');
  try {
    return injectOverlay(index) === index;
  } catch {
    return false;
  }
};

/** OUT/frontend has the overlay and was built from these exact inputs. */
const isCurrent = (
  config: Config,
  state: State | null,
  archive: string,
  overlay: string | Error
): boolean =>
  state?.overlay === true &&
  state.archiveFingerprint === archive &&
  state.overlayFingerprint === overlay &&
  isComplete(config);

const writeAtomic = (path: string, data: string, mode?: number): void => {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.cw-${process.pid}.tmp`;
  writeFileSync(temporary, data, mode === undefined ? undefined : { mode });
  renameSync(temporary, path);
};

// flock(2) belongs to the open file, so the kernel releases it when this
// process exits, however it exits. The lock file is never removed: a run that
// opened it before the removal and a run that creates a new one would each
// hold a lock on a different inode.
const withLock = async <T>(config: Config, work: () => Promise<T>): Promise<T> => {
  mkdirSync(config.outDir, { recursive: true });
  const lock = join(config.outDir, '.sync.lock');
  const fd = openSync(lock, 'a+');
  try {
    const libc = dlopen('libc.so.6', {
      flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 }
    });
    if (libc.symbols.flock(fd, LOCK_EX | LOCK_NB) !== 0)
      throw new BusyError(`another sync holds ${lock}`);
    return await work();
  } finally {
    closeSync(fd);
  }
};

const LEFTOVER = /^frontend\.(staging|old)\.\d+$/u;

// Under the lock no other sync runs, so every staging or retired directory is
// a leftover from a run that stopped early. A run that stopped between its two
// renames left no live frontend; its retired one is the last live frontend.
const recoverLeftovers = (config: Config): { restored: string | null; removed: string[] } => {
  const live = frontendDir(config);
  const leftovers = readdirSync(config.outDir).filter((name) => LEFTOVER.test(name));
  let restored: string | null = null;
  if (!existsSync(live)) {
    const retired = leftovers
      .filter((name) => name.startsWith('frontend.old.'))
      .filter((name) => isRegularFile(join(config.outDir, name, 'index.html')))
      .sort(
        (a, b) =>
          statSync(join(config.outDir, b)).mtimeMs - statSync(join(config.outDir, a)).mtimeMs
      );
    if (retired[0]) {
      renameSync(join(config.outDir, retired[0]), live);
      restored = retired[0];
    }
  }
  const removed = leftovers.filter((name) => name !== restored);
  for (const name of removed) rmSync(join(config.outDir, name), { recursive: true, force: true });
  return { restored, removed };
};

const clausewisePlugin = (config: Config): BunPlugin => ({
  name: 'clausewise-source',
  setup(build) {
    build.onResolve({ filter: /^clausewise:(layout|measure)$/u }, (args) => ({
      path: args.path === 'clausewise:layout' ? layoutEntry(config) : measureEntry(config)
    }));
  }
});

const buildOverlay = async (config: Config): Promise<string> => {
  const result = await Bun.build({
    entrypoints: [join(HERE, 'overlay.ts')],
    target: 'browser',
    format: 'esm',
    minify: true,
    plugins: [clausewisePlugin(config)]
  });
  if (!result.success || result.outputs.length !== 1)
    throw new SyncError(`overlay build failed:\n${result.logs.map(String).join('\n')}`);
  return result.outputs[0]!.text();
};

const assertRegularTree = (root: string): void => {
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (!entry.isFile()) throw new SyncError(`${path} is not a regular file`);
    }
  };
  walk(root);
};

// T3 Code watches the parent for a replaced directory and reloads 300 ms
// after the last event, so it only ever loads a complete tree. The retired
// tree stays until the new one is in place, so a failed rename restores it.
const swap = (config: Config, staging: string): void => {
  const live = frontendDir(config);
  const retired = join(config.outDir, `frontend.old.${process.pid}`);
  const hadLive = existsSync(live);
  if (hadLive) renameSync(live, retired);
  try {
    renameSync(staging, live);
  } catch (error) {
    if (hadLive) renameSync(retired, live);
    throw error;
  }
  rmSync(retired, { recursive: true, force: true });
};

type SyncResult = { readonly changed: boolean; readonly state: State };

const sync = async (config: Config, force: boolean): Promise<SyncResult> => {
  const archive = openArchive(config);
  return withLock(config, async () => {
    const { restored, removed } = recoverLeftovers(config);
    if (restored) console.log(`restored interrupted swap: ${restored} -> frontend`);
    if (removed.length > 0) console.log(`removed leftovers: ${removed.join(', ')}`);
    const archivePrint = archiveFingerprint(archive);
    const overlayPrint = tryOverlayFingerprint(config);
    const previous = readState(config);
    if (!force && isCurrent(config, previous, archivePrint, overlayPrint))
      return { changed: false, state: previous! };

    let bundle: string | null = null;
    let failure: unknown = overlayPrint instanceof Error ? overlayPrint : null;
    if (failure === null) {
      try {
        bundle = await buildOverlay(config);
      } catch (error) {
        failure = error;
      }
    }
    const live = frontendDir(config);
    const liveMatchesArchive =
      previous?.archiveFingerprint === archivePrint &&
      (previous.overlay ? isComplete(config) : isRegularFile(join(live, 'index.html')));
    if (bundle === null && liveMatchesArchive)
      throw new OverlayError(
        `overlay build failed; kept ${live}, which matches the archive:\n${String(failure)}`
      );

    const staging = join(config.outDir, `frontend.staging.${process.pid}`);
    let files: number;
    try {
      ({ files } = extract(archive, CLIENT_PATH, staging));
      if (bundle !== null) {
        writeFileSync(join(staging, OVERLAY_JS_FILE), bundle);
        copyFileSync(join(HERE, 'overlay.css'), join(staging, OVERLAY_CSS_FILE));
        const indexPath = join(staging, 'index.html');
        writeFileSync(indexPath, injectOverlay(readFileSync(indexPath, 'utf8')));
      }
      assertRegularTree(staging);
    } catch (error) {
      rmSync(staging, { recursive: true, force: true });
      throw error;
    }
    swap(config, staging);

    const state: State = {
      version: STATE_VERSION,
      archiveFingerprint: archivePrint,
      overlayFingerprint: overlayPrint instanceof Error ? null : overlayPrint,
      overlay: bundle !== null,
      asar: config.asar,
      clausewiseDir: config.clausewiseDir,
      files: bundle === null ? files : files + 2,
      overlayBytes: bundle === null ? 0 : Buffer.byteLength(bundle),
      syncedAt: new Date().toISOString()
    };
    writeAtomic(statePath(config), `${JSON.stringify(state, null, 2)}\n`);
    if (bundle === null)
      throw new OverlayError(
        `overlay build failed; installed the plain T3 Code client of the current archive in ${live}:\n${String(failure)}`
      );
    return { changed: true, state };
  });
};

type Settings = Record<string, unknown>;

const readSettings = (path: string): Settings => {
  if (!existsSync(path)) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new SyncError(`${path} is not valid JSON; refusing to rewrite it (${String(error)})`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    throw new SyncError(`${path} does not hold a JSON object`);
  return parsed as Settings;
};

const writeSettings = (path: string, settings: Settings): void => {
  const mode = existsSync(path) ? statSync(path).mode & 0o777 : 0o600;
  writeAtomic(path, JSON.stringify(settings), mode);
};

const ourDirectory = (config: Config): string => {
  const dir = frontendDir(config);
  // T3 Code compares the saved directory with its realpath at startup.
  return existsSync(dir) ? realpathSync(dir) : dir;
};

const configuredDirectory = (settings: Settings): string | null => {
  const value = settings.customFrontend;
  if (typeof value !== 'object' || value === null || !('directory' in value)) return null;
  const directory = (value as { directory: unknown }).directory;
  return typeof directory === 'string' ? directory : null;
};

const enable = (config: Config): boolean => {
  const settings = readSettings(config.settings);
  const directory = ourDirectory(config);
  if (configuredDirectory(settings) === directory) return false;
  writeSettings(config.settings, { ...settings, customFrontend: { directory } });
  return true;
};

const disable = (config: Config): boolean => {
  const settings = readSettings(config.settings);
  if (!Object.hasOwn(settings, 'customFrontend')) return false;
  const { customFrontend: _, ...rest } = settings;
  writeSettings(config.settings, rest);
  return true;
};

const status = async (config: Config): Promise<Record<string, unknown>> => {
  const settings = readSettings(config.settings);
  const state = readState(config);
  const complete = isComplete(config);
  let current: boolean | null = null;
  try {
    current = isCurrent(
      config,
      state,
      archiveFingerprint(openArchive(config)),
      tryOverlayFingerprint(config)
    );
  } catch {
    current = null;
  }
  return {
    frontend: frontendDir(config),
    complete,
    current,
    enabled: configuredDirectory(settings) === ourDirectory(config),
    customFrontend: settings.customFrontend ?? null,
    settings: config.settings,
    state
  };
};

const describe = (result: SyncResult, config: Config): string =>
  result.changed
    ? `synced ${result.state.files} files, overlay ${result.state.overlayBytes} bytes -> ${frontendDir(config)}`
    : `up to date: ${frontendDir(config)}`;

const main = async (argv: readonly string[]): Promise<number> => {
  let parsed;
  try {
    parsed = parse(argv);
  } catch (error) {
    const message = (error as Error).message;
    if (message) console.error(message);
    console.error(USAGE);
    return message ? EXIT_INPUT : 0;
  }
  const { command, force, config } = parsed;
  try {
    switch (command) {
      case 'check': {
        const current = isCurrent(
          config,
          readState(config),
          archiveFingerprint(openArchive(config)),
          tryOverlayFingerprint(config)
        );
        console.log(current ? 'current' : 'sync needed');
        return current ? 0 : EXIT_SYNC_NEEDED;
      }
      case 'status': {
        console.log(JSON.stringify(await status(config), null, 2));
        return 0;
      }
      case 'disable': {
        console.log(
          disable(config)
            ? `removed customFrontend from ${config.settings}`
            : `customFrontend already absent from ${config.settings}`
        );
        return 0;
      }
      case 'enable': {
        console.log(describe(await sync(config, force), config));
        console.log(
          enable(config)
            ? `set customFrontend.directory in ${config.settings}`
            : `customFrontend already points at ${ourDirectory(config)}`
        );
        return 0;
      }
      case 'sync': {
        console.log(describe(await sync(config, force), config));
        return 0;
      }
    }
  } catch (error) {
    if (error instanceof OverlayError) {
      console.error(`t3code-clausewise-sync: warning: ${error.message}`);
      return 1;
    }
    console.error(`t3code-clausewise-sync: ${(error as Error).message}`);
    if (error instanceof BusyError) return EXIT_BUSY;
    if (error instanceof InputError || error instanceof AsarError) return EXIT_INPUT;
    return 1;
  }
};

process.exit(await main(Bun.argv.slice(2)));
