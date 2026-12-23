import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { testingConfig } from '../../../src/config.mts';
import { checkDependency, checkTargets, clientState, EXCLUDE_START, syncTargets, writeDependency, writeExclude, writeTargets } from '../../../src/services/targets-sync.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

async function put(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/** A framework-like workspace: pnpm and uv lockfiles, a db module with Postgres, a media module. */
async function workspace(): Promise<string> {
  const root = await tmpDir();
  await put(root, {
    'package.json': '{ "name": "@acme/shop" }\n',
    'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
    'uv.lock': 'version = 1\n',
    'modules/db/module.toml': 'name = "db"\n[testing]\nservices = ["postgres"]\nbinaries = ["git"]\n',
    'modules/media/module.toml': 'name = "media"\n[testing]\nbinaries = ["ffprobe==7.1", "git"]\n',
  });
  return root;
}

const cfg = testingConfig.parse({
  targets: { devbox: { wantTokens: 12, minTokens: 4 }, 'devbox-runpod': { image: 'ghcr.io/acme/devbox:1', provision: 'corepack enable' } },
});

describe('syncTargets', () => {
  it('writes the devbox config from the testing config and the module manifests', async () => {
    const root = await workspace();
    expect(syncTargets(root, cfg)).toEqual({
      path: '.devbox/config.env',
      content: [
        '# Written by lw test targets sync from the testing config and the module manifests. Do not edit.',
        '# The format: node_modules/@launchwrighthq/devbox-client/README.md',
        'DEVBOX_PROJECT=acme-shop',
        'DEVBOX_WANT_TOKENS=12',
        'DEVBOX_MIN_TOKENS=4',
        'DEVBOX_SETUP_INPUTS="pnpm-lock.yaml uv.lock"',
        'DEVBOX_REQUIRES="ffprobe=7.1 git"',
        'DEVBOX_SERVICES=postgres',
        'DEVBOX_SERVICE_ENV=postgres=LW_TEST_DATABASE_URL',
        'DEVBOX_ENVIRONMENT="export LW_TEST_RUN_ID=p$$$RANDOM LW_TEST_DATABASE_URL=${LW_TEST_DATABASE_URL/#postgresql+psycopg:/postgresql:}"',
        'DEVBOX_VITEST_MAIN_FILES=**/tests/vitest.plugins.mts',
        'DEVBOX_RUNPOD_IMAGE=ghcr.io/acme/devbox:1',
        'DEVBOX_PROVISION="corepack enable"',
        '',
      ].join('\n'),
    });
  });

  it('writes no token key when targets.devbox sets none, so the devbox client sizes the gate', async () => {
    const root = await workspace();
    const content = syncTargets(root, testingConfig.parse({ targets: { devbox: {} } })).content;
    expect(content).not.toContain('DEVBOX_WANT_TOKENS');
    expect(content).not.toContain('DEVBOX_MIN_TOKENS');
    expect(content).toContain('DEVBOX_PROJECT=acme-shop\nDEVBOX_SETUP_INPUTS=');
  });

  it('names the Vitest config and the plugin files of the preset as main-process files', async () => {
    const root = await workspace();
    await put(root, { 'vitest.config.mts': 'export default {};\n' });
    expect(syncTargets(root, cfg).content).toContain('\nDEVBOX_VITEST_MAIN_FILES="vitest.config.mts **/tests/vitest.plugins.mts"\n');
  });

  it('writes the exclude list once and keeps the project edits', async () => {
    const root = await workspace();
    expect(await writeExclude(root)).toBe('written');
    expect(await readFile(join(root, '.devbox', 'exclude'), 'utf8')).toBe(EXCLUDE_START);
    await put(root, { '.devbox/exclude': '/.lw/\n/data/\n' });
    expect(await writeExclude(root)).toBe('kept');
    expect(await readFile(join(root, '.devbox', 'exclude'), 'utf8')).toBe('/.lw/\n/data/\n');
  });

  it('requires playwright-deps for a Playwright browser binary and installs the browsers through qa', async () => {
    const root = await workspace();
    await put(root, {
      'modules/qa/module.toml': 'name = "qa"\n[testing]\nbinaries = ["git", "chrome-headless-shell", "ffmpeg-linux", "ffmpeg"]\n',
      'modules/qa/ts/package.json': '{ "name": "@launchwrighthq/qa" }\n',
    });
    const content = syncTargets(root, cfg).content;
    expect(content).toContain('DEVBOX_REQUIRES="ffmpeg ffprobe=7.1 git playwright-deps"\n');
    expect(content).toContain('DEVBOX_SETUP="devbox_install_locks && pnpm --filter @launchwrighthq/qa exec playwright install chromium"\n');
    expect(content).toContain('DEVBOX_SETUP_OUTPUTS=~/.cache/ms-playwright\n');
  });

  it('installs the browsers with the Playwright of a project that lists one in testing.binaries', async () => {
    const root = await tmpDir();
    await put(root, { 'package.json': '{ "name": "shop" }\n', 'pnpm-lock.yaml': 'lockfileVersion: 9.0\n' });
    const content = syncTargets(root, testingConfig.parse({ binaries: ['chrome-headless-shell', 'git'] })).content;
    expect(content).toContain('DEVBOX_REQUIRES="git playwright-deps"\n');
    expect(content).toContain('DEVBOX_SETUP="devbox_install_locks && pnpm exec playwright install chromium"\n');
  });

  it('declares the testing.targets.devbox.setupOutputs after the Playwright browsers', async () => {
    const root = await workspace();
    const own = testingConfig.parse({ binaries: ['chrome-headless-shell'], targets: { devbox: { setupOutputs: ['~/.cache/models', '~/.cache/ms-playwright'] } } });
    expect(syncTargets(root, own).content).toContain('DEVBOX_SETUP_OUTPUTS="~/.cache/ms-playwright ~/.cache/models"\n');
    expect(syncTargets(root, cfg).content).not.toContain('DEVBOX_SETUP_OUTPUTS');
  });

  it('writes DEVBOX_GIT_OBJECTS only when testing.targets.devbox.gitObjects is set', async () => {
    const root = await workspace();
    const own = testingConfig.parse({ targets: { devbox: { gitObjects: 'head' } } });
    expect(syncTargets(root, own).content).toContain('DEVBOX_GIT_OBJECTS=head\n');
    expect(syncTargets(root, cfg).content).not.toContain('DEVBOX_GIT_OBJECTS');
    expect(testingConfig.safeParse({ targets: { devbox: { gitObjects: 'all' } } }).success).toBe(false);
  });

  it('writes the setup command, the setup inputs, the forwarded names and a config service', async () => {
    const root = await workspace();
    const own = testingConfig.parse({
      binaries: ['chrome-headless-shell'],
      services: ['minio', 'postgres'],
      passEnv: ['JAVA_HOME'],
      targets: { devbox: { setup: 'node tools/restore-vendor.mjs', setupInputs: ['vendor.lock', 'uv.lock'], forwardEnv: ['GH_REGISTRY', 'JAVA_HOME'] } },
    });
    await writeTargets(root, own);
    const content = await readFile(join(root, '.devbox', 'config.env'), 'utf8');
    expect(content).toContain('DEVBOX_SETUP="devbox_install_locks && node tools/restore-vendor.mjs && pnpm exec playwright install chromium"\n');
    expect(content).toContain('DEVBOX_SETUP_INPUTS="pnpm-lock.yaml uv.lock vendor.lock"\n');
    expect(content).toContain('DEVBOX_FORWARD_ENV="GH_REGISTRY JAVA_HOME"\n');
    expect(content).toContain('DEVBOX_SERVICES="postgres minio"\n');
    expect(content).toContain(' LW_TEST_PASS_ENV=JAVA_HOME"\n');
    expect(await checkTargets(root, own)).toBe(true);
    const moved = testingConfig.parse({ ...own, targets: { devbox: { setup: 'node tools/restore-vendor.mjs', setupInputs: ['vendor.lock', 'uv.lock'], forwardEnv: ['GH_REGISTRY'] } } });
    expect(await checkTargets(root, moved)).toBe(false);
  });

  it('runs the setup command alone when no browser needs an install', async () => {
    const root = await workspace();
    const own = testingConfig.parse({ targets: { devbox: { setup: 'node tools/restore-vendor.mjs' } } });
    expect(syncTargets(root, own).content).toContain('DEVBOX_SETUP="devbox_install_locks && node tools/restore-vendor.mjs"\n');
  });

  it('runs the prepare command before the lockfile install, so vendored packages exist for it', async () => {
    const root = await workspace();
    const own = testingConfig.parse({ targets: { devbox: { prepare: 'bash .devbox/restore-vendor.sh', setup: 'node tools/build.mjs' } } });
    expect(syncTargets(root, own).content).toContain('DEVBOX_SETUP="bash .devbox/restore-vendor.sh && devbox_install_locks && node tools/build.mjs"\n');
  });

  it('exports the project environment words after its own in DEVBOX_ENVIRONMENT', async () => {
    const root = await workspace();
    const own = testingConfig.parse({ targets: { devbox: { environment: ['WORKERS=2', 'LW_TEST_TOOLS_DIR=/opt/tools'] } } });
    expect(syncTargets(root, own).content).toMatch(/DEVBOX_ENVIRONMENT=".* WORKERS=2 LW_TEST_TOOLS_DIR=\/opt\/tools"\n/);
  });

  it('refuses a project environment word with a space or a credential-shaped name', () => {
    expect(testingConfig.safeParse({ targets: { devbox: { environment: ['A=b c'] } } }).success).toBe(false);
    expect(testingConfig.safeParse({ targets: { devbox: { environment: ['API_TOKEN=x'] } } }).success).toBe(false);
  });

  it('refuses a testing.targets.devbox.forwardEnv entry that is no env name', () => {
    expect(testingConfig.safeParse({ targets: { devbox: { forwardEnv: ['A B'] } } }).success).toBe(false);
  });

  it('refuses a testing.targets.devbox.setupOutputs path that devbox cannot read', () => {
    for (const path of ['../shared', '/tmp/x', '-x', 'a b', 'a/../b']) {
      expect(testingConfig.safeParse({ targets: { devbox: { setupOutputs: [path] } } }).success).toBe(false);
    }
  });

  it('targets sync --check fails after a module adds a binary', async () => {
    const root = await workspace();
    await writeTargets(root, cfg);
    expect(await checkTargets(root, cfg)).toBe(true);
    await put(root, { 'modules/media/module.toml': 'name = "media"\n[testing]\nbinaries = ["ffprobe==7.1", "git", "ffmpeg>=6"]\n' });
    expect(await checkTargets(root, cfg)).toBe(false);
    await writeTargets(root, cfg);
    expect(await checkTargets(root, cfg)).toBe(true);
    expect(syncTargets(root, cfg).content).toContain('DEVBOX_REQUIRES="ffmpeg ffprobe=7.1 git"\n');
  });

  it('adds the binaries of testing.binaries to the module binaries', async () => {
    const root = await workspace();
    const own = testingConfig.parse({ binaries: ['uv>=0.5', 'git', 'docker'] });
    expect(syncTargets(root, own).content).toContain('DEVBOX_REQUIRES="docker ffprobe=7.1 git uv"\n');
  });

  it('refuses a testing.binaries entry that devbox cannot read and names the key', async () => {
    const root = await workspace();
    const own = testingConfig.parse({ binaries: ['uv;rm'] });
    expect(() => syncTargets(root, own)).toThrow(expect.objectContaining({ code: 'testing.targets', message: expect.stringContaining('testing.binaries') }));
  });

  it('declares the services of the manifests, the rabbitmq management API and the process guard binaries', async () => {
    const root = await workspace();
    await put(root, { 'modules/queue/module.toml': 'name = "queue"\n[testing]\nservices = ["rabbitmq", "redis"]\n' });
    const content = syncTargets(root, testingConfig.parse({ binaries: ['git', 'uv'] })).content;
    expect(content).toContain('DEVBOX_SERVICES="postgres redis rabbitmq"\n');
    expect(content).toContain('DEVBOX_SERVICE_ENV="postgres=LW_TEST_DATABASE_URL redis=LW_TEST_REDIS_URL rabbitmq=LW_TEST_RABBITMQ_URL"\n');
    expect(content).toContain('LW_TEST_RABBITMQ_API_URL=http://guest:guest@127.0.0.1:15672 LW_TEST_BINARIES=git,uv"\n');
  });

  it('declares MinIO with its endpoint and keys and joins them into LW_TEST_S3_URL', async () => {
    const root = await workspace();
    await put(root, { 'modules/storage/module.toml': 'name = "storage"\n[testing]\nservices = ["minio"]\n' });
    const content = syncTargets(root, testingConfig.parse({})).content;
    expect(content).toContain('DEVBOX_SERVICES="postgres minio"\n');
    expect(content).toContain(
      'DEVBOX_SERVICE_ENV="postgres=LW_TEST_DATABASE_URL minio=LW_TEST_S3_ENDPOINT minio-access-key=LW_TEST_S3_ACCESS_KEY minio-secret-key=LW_TEST_S3_SECRET_KEY"\n',
    );
    expect(content).toContain(' LW_TEST_S3_URL=http://$LW_TEST_S3_ACCESS_KEY:$LW_TEST_S3_SECRET_KEY@${LW_TEST_S3_ENDPOINT#http://}"\n');
  });

  it('requires psql, pg_dump, pdftotext and ffmpeg of a project list and passes them to the process guard', async () => {
    const root = await tmpDir();
    await put(root, { 'package.json': '{ "name": "acme" }\n', 'pnpm-lock.yaml': 'lockfileVersion: 9.0\n' });
    const product = ['psql', 'pg_dump', 'pdftotext', 'ffmpeg'];
    const content = syncTargets(root, testingConfig.parse({ binaries: product })).content;
    expect(content).toContain(`DEVBOX_REQUIRES="${[...product].sort().join(' ')}"\n`);
    expect(content).toContain(`LW_TEST_BINARIES=${product.join(',')}"\n`);
  });

  it('declares no service and no database URL for manifests without services', async () => {
    const root = await tmpDir();
    await put(root, { 'package.json': '{ "name": "shop" }\n', 'pnpm-lock.yaml': 'lockfileVersion: 9.0\n' });
    const content = syncTargets(root, testingConfig.parse({})).content;
    expect(content).not.toMatch(/^DEVBOX_(SERVICES|SERVICE_ENV|REQUIRES)=/m);
    expect(content).toContain('DEVBOX_ENVIRONMENT="export LW_TEST_RUN_ID=p$$$RANDOM"\n');
  });

  it('refuses a binary entry that devbox cannot read', async () => {
    const root = await workspace();
    await put(root, { 'modules/media/module.toml': 'name = "media"\n[testing]\nbinaries = ["ff;rm"]\n' });
    expect(() => syncTargets(root, cfg)).toThrow(expect.objectContaining({ code: 'testing.targets' }));
  });
});

describe('writeDependency', () => {
  it('pins the devbox client in the devDependencies in name order and keeps the other fields', async () => {
    const root = await tmpDir();
    await put(root, { 'package.json': '{ "name": "shop", "private": true, "devDependencies": { "vitest": "^5.1.0", "@types/node": "^22.19.0" } }\n' });
    const pinned = testingConfig.parse({ targets: { devbox: { version: '3.0.0' } } });
    expect(checkDependency(root, pinned)).toBe(false);
    expect(await writeDependency(root, pinned)).toBe('written');
    expect(JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))).toEqual({
      name: 'shop',
      private: true,
      devDependencies: { '@launchwrighthq/devbox-client': 'github:launchwrighthq/devbox-client#v3.0.0', '@types/node': '^22.19.0', vitest: '^5.1.0' },
    });
    expect(checkDependency(root, pinned)).toBe(true);
    expect(await writeDependency(root, pinned)).toBe('same');
  });

  it('moves the pin to the tag of a new testing.targets.devbox.version', async () => {
    const root = await tmpDir();
    await put(root, { 'package.json': '{ "name": "shop", "devDependencies": { "@launchwrighthq/devbox-client": "github:launchwrighthq/devbox-client#v3.0.0" } }\n' });
    const moved = testingConfig.parse({ targets: { devbox: { version: '3.1.0' } } });
    expect(await writeDependency(root, moved)).toBe('written');
    expect(JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).devDependencies).toEqual({ '@launchwrighthq/devbox-client': 'github:launchwrighthq/devbox-client#v3.1.0' });
  });

  it('refuses a project without package.json and names the file', async () => {
    const root = await tmpDir();
    await expect(writeDependency(root, cfg)).rejects.toMatchObject({ code: 'testing.targets', message: expect.stringContaining('has no package.json') });
  });
});

describe('clientState', () => {
  it('compares the VERSION of the installed package with the pin', async () => {
    const root = await tmpDir();
    const pinned = testingConfig.parse({ targets: { devbox: { version: '3.0.0' } } });
    expect(await clientState(root, pinned)).toEqual({ state: 'missing', client: 'node_modules/.bin/devbox', want: '3.0.0' });
    await put(root, { 'node_modules/.bin/devbox': '', 'node_modules/@launchwrighthq/devbox-client/VERSION': '2.0.0\n' });
    expect(await clientState(root, pinned)).toEqual({ state: 'differs', client: 'node_modules/@launchwrighthq/devbox-client', want: '3.0.0', have: '2.0.0' });
    await put(root, { 'node_modules/@launchwrighthq/devbox-client/VERSION': '3.0.0\n' });
    expect(await clientState(root, pinned)).toMatchObject({ state: 'same', have: '3.0.0' });
  });
});

