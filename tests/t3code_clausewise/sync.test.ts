import { beforeAll, describe, expect, test } from 'bun:test';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import {
  INDEX_HTML,
  isolated,
  nonRegular,
  REAL_ASAR,
  runSync,
  SOURCE,
  useTempDirs,
  writeClientAsar,
  writeStubClausewise
} from './fixtures.ts';

const tempDir = useTempDirs();

const CLIENT = {
  'index.html': INDEX_HTML,
  'favicon.ico': 'icon',
  assets: { 'index-test.js': 'console.log("t3")' }
};

type Sandbox = {
  dir: string;
  asar: string;
  args: string[];
  frontend: string;
  settings: string;
  /** The stub Clausewise checkout, when the sandbox uses one. */
  clausewise: string;
};

const sandbox = ({ stub = false } = {}): Sandbox => {
  const dir = tempDir();
  const asar = join(dir, 'app.asar');
  writeClientAsar(asar, CLIENT);
  const clausewise = join(dir, 'clausewise');
  if (stub) writeStubClausewise(clausewise);
  return {
    dir,
    asar,
    args: stub ? isolated(dir, asar, clausewise) : isolated(dir, asar),
    frontend: join(dir, 'out', 'frontend'),
    settings: join(dir, 'desktop-settings.json'),
    clausewise
  };
};

const MEASURE = 'src/lib/reader/measure.ts';

const ok = (args: string[]): string => {
  const run = runSync(args);
  expect({ code: run.code, stderr: run.stderr }).toEqual({ code: 0, stderr: '' });
  return run.stdout;
};

const inode = (path: string): number => statSync(path).ino;

describe('sync', () => {
  let built: Sandbox;
  beforeAll(() => {
    built = sandbox();
    ok(built.args);
  });

  test('builds a frontend from the archive client with the overlay injected', () => {
    const { frontend } = built;
    const index = readFileSync(join(frontend, 'index.html'), 'utf8');
    expect(index).toContain('src="/assets/index-test.js"');
    expect(index).toContain('<link rel="stylesheet" href="/clausewise-overlay.css">');
    expect(index).toContain('<script type="module" src="/clausewise-overlay.js"></script>');
    expect(readFileSync(join(frontend, 'assets/index-test.js'), 'utf8')).toBe('console.log("t3")');
    expect(readFileSync(join(frontend, 'clausewise-overlay.css'), 'utf8')).toBe(
      readFileSync(join(SOURCE, 'overlay.css'), 'utf8')
    );
    const bundle = readFileSync(join(frontend, 'clausewise-overlay.js'), 'utf8');
    expect(() => new Bun.Transpiler({ loader: 'js' }).scan(bundle)).not.toThrow();
    expect(bundle).not.toMatch(/\bfrom\s*["']clausewise:/u);
    expect(nonRegular(join(built.dir, 'out'))).toEqual([]);
  });

  test('a second run with unchanged inputs keeps the live frontend and reports current', () => {
    const before = inode(built.frontend);

    ok(built.args);

    expect(inode(built.frontend)).toBe(before);
    expect(runSync([...built.args, '--check']).code).toBe(0);
  });

  test('a changed archive is detected by --check and rebuilt by the next run', () => {
    const box = sandbox();
    ok(box.args);
    const before = inode(box.frontend);
    writeClientAsar(box.asar, { ...CLIENT, 'index.html': INDEX_HTML.replace('lang="en"', 'lang="de"') });

    expect(runSync([...box.args, '--check']).code).toBe(1);
    ok(box.args);

    expect(inode(box.frontend)).not.toBe(before);
    const index = readFileSync(join(box.frontend, 'index.html'), 'utf8');
    expect(index).toContain('lang="de"');
    expect(index).toContain('src="/clausewise-overlay.js"');
  });

  test('a damaged frontend is rebuilt even when the inputs are unchanged', () => {
    const box = sandbox();
    ok(box.args);
    rmSync(join(box.frontend, 'clausewise-overlay.js'));

    expect(runSync([...box.args, '--check']).code).toBe(1);
    ok(box.args);

    expect(statSync(join(box.frontend, 'clausewise-overlay.js')).size).toBeGreaterThan(0);
  });

  test('leftovers of an interrupted run are removed and the live frontend survives', () => {
    const box = sandbox();
    ok(box.args);
    const out = join(box.dir, 'out');
    for (const name of ['frontend.staging.4242', 'frontend.old.4243']) {
      mkdirSync(join(out, name, 'assets'), { recursive: true });
      writeFileSync(join(out, name, 'index.html'), 'partial');
    }

    ok(box.args);

    expect(existsSync(join(out, 'frontend.staging.4242'))).toBe(false);
    expect(existsSync(join(out, 'frontend.old.4243'))).toBe(false);
    expect(readFileSync(join(box.frontend, 'index.html'), 'utf8')).toContain('clausewise-overlay.js');
  });

  test('a run interrupted between the two renames converges on the next run', () => {
    const box = sandbox();
    ok(box.args);
    const out = join(box.dir, 'out');
    // State after `frontend` was retired but before staging moved into place.
    Bun.spawnSync(['mv', box.frontend, join(out, 'frontend.old.777')]);

    ok(box.args);

    expect(existsSync(join(out, 'frontend.old.777'))).toBe(false);
    expect(readFileSync(join(box.frontend, 'index.html'), 'utf8')).toContain('clausewise-overlay.js');
  });

  test('a lock held by another process stops the run; once that process is killed, its lock file blocks nothing', async () => {
    const box = sandbox();
    ok(box.args);
    const before = inode(box.frontend);
    const lock = join(box.dir, 'out', '.sync.lock');
    const holder = Bun.spawn(
      [
        'python3',
        '-c',
        'import fcntl, os, sys, time\nfd = os.open(sys.argv[1], os.O_RDWR | os.O_CREAT)\nfcntl.flock(fd, fcntl.LOCK_EX)\nprint("locked", flush=True)\ntime.sleep(60)',
        lock
      ],
      { stdout: 'pipe', stderr: 'inherit' }
    );
    await holder.stdout.getReader().read();

    const busy = runSync([...box.args, '--force']);
    holder.kill('SIGKILL');
    await holder.exited;

    expect(busy.code).toBe(75);
    expect(inode(box.frontend)).toBe(before);
    expect(existsSync(lock)).toBe(true);
    ok([...box.args, '--force']);
    expect(inode(box.frontend)).not.toBe(before);
  });

  test.each([
    ['a missing archive', (box: Sandbox) => rmSync(box.asar)],
    ['a file that is not an archive', (box: Sandbox) => writeFileSync(box.asar, 'not an archive at all')]
  ])('%s is an input error for sync and --check and leaves the output directory alone', (_, spoil) => {
    const box = sandbox();
    spoil(box);
    expect(runSync(box.args).code).toBe(2);
    expect(runSync([...box.args, '--check']).code).toBe(2);
    expect(existsSync(join(box.dir, 'out'))).toBe(false);
  });

  test('unknown flags are usage errors', () => {
    expect(runSync(['--bogus']).code).toBe(2);
    expect(runSync(['--check', '--bogus']).code).toBe(2);
    expect(runSync(['--enable', '--disable']).code).toBe(2);
  });
});

describe('overlay build failure', () => {
  const index = (box: Sandbox): string => readFileSync(join(box.frontend, 'index.html'), 'utf8');

  test('a failed rebuild after an interrupted swap keeps the restored frontend', () => {
    const box = sandbox({ stub: true });
    ok(box.args);
    const out = join(box.dir, 'out');
    // State after `frontend` was retired but before staging moved into place.
    Bun.spawnSync(['mv', box.frontend, join(out, 'frontend.old.777')]);
    rmSync(join(box.clausewise, MEASURE));

    const run = runSync(box.args);

    expect(run.code).toBe(1);
    expect(index(box)).toContain('src="/clausewise-overlay.js"');
    expect(existsSync(join(out, 'frontend.old.777'))).toBe(false);
  });

  test('a broken Clausewise checkout after an archive update installs the plain matching client', () => {
    const box = sandbox({ stub: true });
    ok(box.args);
    writeClientAsar(box.asar, { ...CLIENT, 'index.html': INDEX_HTML.replace('lang="en"', 'lang="de"') });
    rmSync(join(box.clausewise, MEASURE));

    const failed = runSync(box.args);

    expect(failed.code).toBe(1);
    expect(failed.stderr).toContain('warning');
    expect(index(box)).toBe(INDEX_HTML.replace('lang="en"', 'lang="de"'));
    expect(nonRegular(join(box.dir, 'out'))).toEqual([]);
    expect(JSON.parse(ok([...box.args, '--status'])).state).toMatchObject({ overlay: false });
    expect(runSync([...box.args, '--check']).code).toBe(1);

    writeStubClausewise(box.clausewise);
    ok(box.args);

    expect(index(box)).toContain('lang="de"');
    expect(index(box)).toContain('src="/clausewise-overlay.js"');
    expect(runSync([...box.args, '--check']).code).toBe(0);
  });

  test('a damaged overlay frontend with a broken Clausewise checkout is replaced by the plain matching client', () => {
    const box = sandbox({ stub: true });
    ok(box.args);
    rmSync(join(box.frontend, 'clausewise-overlay.js'));
    rmSync(join(box.clausewise, MEASURE));

    const run = runSync(box.args);

    expect(run.code).toBe(1);
    expect(index(box)).toBe(INDEX_HTML);
    expect(JSON.parse(ok([...box.args, '--status'])).state).toMatchObject({ overlay: false });
  });

  test('a client whose index.html cannot take the overlay fails and leaves no staging directory', () => {
    const box = sandbox({ stub: true });
    writeClientAsar(box.asar, { ...CLIENT, 'index.html': '<html><body></body></html>' });

    const run = runSync(box.args);

    expect(run.code).toBe(1);
    expect(readdirSync(join(box.dir, 'out')).filter((name) => name.startsWith('frontend'))).toEqual([]);
  });

  test('an edit to the overlay or Clausewise sources makes --check report a needed sync', () => {
    const box = sandbox({ stub: true });
    const lib = join(box.dir, 'lib');
    cpSync(SOURCE, lib, { recursive: true });
    const run = (extra: string[] = []) => runSync([...box.args, ...extra], join(lib, 'sync.ts'));
    expect(run().code).toBe(0);
    expect(run(['--check']).code).toBe(0);

    appendFileSync(join(lib, 'overlay.css'), '\n.cw-line { color: inherit; }\n');
    expect(run(['--check']).code).toBe(1);
    expect(run().code).toBe(0);
    expect(run(['--check']).code).toBe(0);

    appendFileSync(join(box.clausewise, 'src/lib/layout/index.ts'), '\nexport const edited = true;\n');
    expect(run(['--check']).code).toBe(1);
  });
});

describe('desktop settings', () => {
  const settings = (box: Sandbox): Record<string, unknown> =>
    JSON.parse(readFileSync(box.settings, 'utf8'));
  const UNRELATED = {
    mainWindowBounds: { x: 16, y: 10, width: 1900, height: 1136 },
    mainWindowMaximized: true,
    serverExposureMode: 'network-accessible',
    updateChannelConfiguredByUser: true
  };

  test('--enable builds the frontend and points customFrontend at its real path', () => {
    const box = sandbox();
    writeFileSync(box.settings, JSON.stringify(UNRELATED));

    ok([...box.args, '--enable']);

    expect(settings(box)).toEqual({
      ...UNRELATED,
      customFrontend: { directory: realpathSync(box.frontend) }
    });
    expect(existsSync(join(box.frontend, 'clausewise-overlay.js'))).toBe(true);
  });

  test('--enable twice leaves the settings file byte-identical', () => {
    const box = sandbox();
    writeFileSync(box.settings, JSON.stringify(UNRELATED));
    ok([...box.args, '--enable']);
    const first = readFileSync(box.settings, 'utf8');
    const firstInode = inode(box.settings);

    ok([...box.args, '--enable']);

    expect(readFileSync(box.settings, 'utf8')).toBe(first);
    expect(inode(box.settings)).toBe(firstInode);
  });

  test('--enable creates the settings file when it does not exist', () => {
    const box = sandbox();
    ok([...box.args, '--enable']);
    expect(settings(box)).toEqual({ customFrontend: { directory: realpathSync(box.frontend) } });
  });

  test('--disable removes customFrontend and keeps every other key', () => {
    const box = sandbox();
    writeFileSync(
      box.settings,
      JSON.stringify({ ...UNRELATED, customFrontend: { directory: '/somewhere' } })
    );

    ok([...box.args, '--disable']);

    expect(settings(box)).toEqual(UNRELATED);
    expect(existsSync(join(box.dir, 'out'))).toBe(false);
  });

  test('--status reports whether the frontend is current and enabled', () => {
    const box = sandbox();
    writeFileSync(box.settings, JSON.stringify(UNRELATED));
    const before = JSON.parse(ok([...box.args, '--status']));
    ok([...box.args, '--enable']);
    const after = JSON.parse(ok([...box.args, '--status']));

    expect(before).toMatchObject({ complete: false, current: false, enabled: false });
    expect(after).toMatchObject({
      complete: true,
      current: true,
      enabled: true,
      customFrontend: { directory: realpathSync(box.frontend) }
    });
    expect(settings(box)).toEqual({ ...UNRELATED, customFrontend: after.customFrontend });
  });

  test('a settings file that is not JSON is never rewritten', () => {
    const box = sandbox();
    writeFileSync(box.settings, '{"mainWindowMaximized": tru');

    expect(runSync([...box.args, '--enable']).code).toBe(1);
    expect(runSync([...box.args, '--disable']).code).toBe(1);
    expect(readFileSync(box.settings, 'utf8')).toBe('{"mainWindowMaximized": tru');
  });
});

describe.skipIf(!existsSync(REAL_ASAR))('sync against the installed T3 Code', () => {
  test('extracts the real client, injects the overlay, and skips the repeat run', () => {
    const dir = tempDir();
    const args = isolated(dir, REAL_ASAR);
    const frontend = join(dir, 'out', 'frontend');

    ok(args);
    const before = inode(frontend);
    ok(args);

    const index = readFileSync(join(frontend, 'index.html'), 'utf8');
    const assets = [...index.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/gu)].map((m) => m[1]!);
    expect(assets.length).toBeGreaterThan(0);
    for (const asset of assets) expect(statSync(join(frontend, asset)).isFile()).toBe(true);
    expect(index).toContain('src="/clausewise-overlay.js"');
    expect(statSync(join(frontend, 'clausewise-overlay.js')).size).toBeGreaterThan(10_000);
    expect(nonRegular(frontend)).toEqual([]);
    expect(inode(frontend)).toBe(before);
  });
});
