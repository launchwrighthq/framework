import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tmpDir } from '../../../../src/services/tmp-dir.mts';
import { SHIMMED, binaryName, callerFile, isLoopback, keptEnv, listedBinaries, liveHosts, servicePorts, writeShims } from '../../../../src/vitest/services/guards.mts';

const GUARD_FILE = fileURLToPath(new URL('../../../../src/vitest/services/guards.mts', import.meta.url));

describe('isLoopback', () => {
  it('accepts the loopback names and addresses', () => {
    for (const host of ['localhost', '127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1', '[::1]']) expect(isLoopback(host)).toBe(true);
  });

  it('refuses every other host', () => {
    for (const host of ['example.com', '10.0.0.1', '0.0.0.0', '128.0.0.1', 'localhost.example.com']) expect(isLoopback(host)).toBe(false);
  });
});

describe('binaryName', () => {
  it('drops the version range and the folder', () => {
    expect(binaryName('ffmpeg>=6')).toBe('ffmpeg');
    expect(binaryName('/usr/bin/git')).toBe('git');
    expect(binaryName('docker')).toBe('docker');
  });
});

describe('keptEnv', () => {
  it('keeps only the spec 2.9.3 variables and sets the fixed ones', () => {
    const env = keptEnv(
      { PATH: '/usr/bin', DATABASE_URL: 'postgres://x', LW_TEST_SEED: '1', VITEST_POOL_ID: '3', CI: 'true', AWS_KEY: 'k' },
      { root: '/tmp/w1', shims: '/tmp/w1/shims' },
    );
    expect(env).toEqual({
      PATH: '/tmp/w1/shims:/usr/bin',
      HOME: '/tmp/w1',
      TMPDIR: '/tmp/w1',
      TZ: 'UTC',
      LANG: 'C.UTF-8',
      CI: 'true',
      LW_TEST_SEED: '1',
      VITEST_POOL_ID: '3',
    });
  });

  it('keeps a Windows Path in any case and points TEMP, TMP and USERPROFILE at the worker root', () => {
    const env = keptEnv(
      { Path: 'C:\\Windows\\System32;C:\\node', SystemRoot: 'C:\\Windows', ComSpec: 'C:\\Windows\\System32\\cmd.exe', TEMP: 'C:\\Temp', APPDATA: 'C:\\AppData' },
      { root: 'C:\\w1', shims: 'C:\\w1\\shims' },
      'win32',
    );
    expect(env).toEqual({
      PATH: 'C:\\w1\\shims;C:\\Windows\\System32;C:\\node',
      SystemRoot: 'C:\\Windows',
      ComSpec: 'C:\\Windows\\System32\\cmd.exe',
      HOME: 'C:\\w1',
      TMPDIR: 'C:\\w1',
      TZ: 'UTC',
      LANG: 'C.UTF-8',
      USERPROFILE: 'C:\\w1',
      TEMP: 'C:\\w1',
      TMP: 'C:\\w1',
    });
  });

  it('does not add the shim folder twice', () => {
    const env = keptEnv({ PATH: '/tmp/w1/shims:/usr/bin' }, { root: '/tmp/w1', shims: '/tmp/w1/shims' });
    expect(env.PATH).toBe('/tmp/w1/shims:/usr/bin');
  });

  it('keeps each set name of LW_TEST_PASS_ENV and no other', () => {
    const env = keptEnv({ PATH: '/usr/bin', PGHOST: '/run/postgresql', AWS_REGION: 'eu', LW_TEST_PASS_ENV: 'PGHOST,TOOLS_HOME' }, { root: '/tmp/w1', shims: '/tmp/w1/shims' });
    expect(env.PGHOST).toBe('/run/postgresql');
    expect(Object.keys(env)).not.toContain('TOOLS_HOME');
    expect(Object.keys(env)).not.toContain('AWS_REGION');
  });
});

describe('writeShims', () => {
  it('writes an executable shim for each blocked binary', async () => {
    const dir = join(await tmpDir(), 'shims');
    writeShims(dir, []);
    for (const name of SHIMMED) expect(statSync(join(dir, name)).mode & 0o111).toBe(0o111);
    const docker = readFileSync(join(dir, 'docker'), 'utf8');
    expect(docker).toContain('exit 127');
    expect(docker).toContain('module.toml [testing] binaries');
  });

  it('writes no shim for a binary that the module lists', async () => {
    const dir = join(await tmpDir(), 'shims');
    writeShims(dir, ['docker>=24']);
    expect(existsSync(join(dir, 'docker'))).toBe(false);
    expect(existsSync(join(dir, 'gh'))).toBe(true);
  });
});

describe('listedBinaries', () => {
  it('gives a project test root the psql, pg_dump, pdftotext and ffmpeg of testing.binaries', async () => {
    const root = await tmpDir();
    const file = join(root, 'apps', 'reports', 'tests', 'integration', 'build.test.mts');
    const product = ['psql', 'pg_dump', 'pdftotext', 'ffmpeg>=6'];
    const listed = listedBinaries(file, { LW_TEST_BINARIES: product.join(',') });
    expect(listed).toEqual(product);
    expect(listed.map(binaryName)).toEqual(['psql', 'pg_dump', 'pdftotext', 'ffmpeg']);
  });
});

describe('servicePorts', () => {
  it('takes the MinIO port from LW_TEST_S3_URL', () => {
    const port = 59123;
    expect(servicePorts({ LW_TEST_S3_URL: `http://lw-minio:lw-minio-local@127.0.0.1:${port}` })).toEqual([port]);
  });

  it('takes the MinIO port from the devbox LW_TEST_S3_ENDPOINT without keys', () => {
    const port = 59124;
    expect(servicePorts({ LW_TEST_S3_ENDPOINT: `http://127.0.0.1:${port}` })).toEqual([port]);
  });
});

async function moduleDir(files: Record<string, string>): Promise<string> {
  const dir = await tmpDir();
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

describe('liveHosts', () => {
  it('takes the hosts that module.toml lists under [testing.live]', async () => {
    const dir = await moduleDir({
      'module.toml': 'name = "m"\n\n[testing.live]\nstripe = ["api.stripe.com", "files.stripe.com"]\n',
      'fixtures/http/stripe/a.json': JSON.stringify({ exchanges: [{ request: { url: 'https://other.example.com/x' } }] }),
    });
    expect(liveHosts(dir, 'stripe')).toEqual(['api.stripe.com', 'files.stripe.com']);
  });

  it('falls back to the hosts of the recorded files of the provider', async () => {
    const dir = await moduleDir({
      'module.toml': 'name = "m"\n',
      'fixtures/http/example/a.json': JSON.stringify({ exchanges: [{ request: { url: 'https://api.example.com/v1/refunds' } }] }),
    });
    expect(liveHosts(dir, 'example')).toEqual(['api.example.com']);
  });

  it('gives no host when neither the manifest nor a recording names one', async () => {
    const dir = await moduleDir({ 'module.toml': 'name = "m"\n' });
    expect(liveHosts(dir, 'nohosts')).toEqual([]);
  });
});

describe('callerFile', () => {
  it('skips node, node_modules and the guards and gives the first other frame', () => {
    const stack = [
      'Error',
      `    at wrapped (${GUARD_FILE}:10:5)`,
      '    at readFileSync (node:fs:450:20)',
      '    at load (/repo/node_modules/lib/index.js:3:1)',
      '    at readData (/repo/modules/a/ts/src/data.mts:4:10)',
      '    at /repo/modules/a/ts/tests/unit/data.test.mts:7:3',
    ].join('\n');
    expect(callerFile(stack)).toBe('/repo/modules/a/ts/src/data.mts');
  });

  it('gives the frame of a @launchwrighthq package in node_modules as product code', () => {
    const library = '/repo/node_modules/.pnpm/@launchwrighthq+qa@1/node_modules/@launchwrighthq/qa/src/world/discover.mts';
    const stack = [
      'Error',
      `    at wrapped (${GUARD_FILE}:10:5)`,
      '    at readFileSync (node:fs:450:20)',
      `    at worldLintFindings (${library}:105:85)`,
      '    at /repo/playground/apps/api/tests/integration/qa.test.mts:57:18',
    ].join('\n');
    expect(callerFile(stack)).toBe(library);
  });
});
