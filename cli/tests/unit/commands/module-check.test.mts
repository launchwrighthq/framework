import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkModule } from '../../../src/commands/module-check.mts';
import { main } from '../../../src/main.mts';
import { capture } from '../../support/cli.mts';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

afterEach(() => {
  vi.restoreAllMocks();
});

async function put(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/** A framework repo with the module `feed` from make:module and an old test folder at its root. */
async function feedWithOldTests(): Promise<string> {
  const root = await tmpDir();
  await put(root, { 'modules/kernel/module.toml': 'name = "kernel"\n' });
  capture();
  expect(await main(['make:module', 'feed'], { cwd: root })).toBe(0);
  await put(root, { 'modules/feed/tests/unit/feed.test.mts': '' });
  vi.restoreAllMocks();
  return root;
}

describe('lw module check', () => {
  it('reports a test file at the top of ts/src once', async () => {
    const root = await feedWithOldTests();
    await put(root, { 'modules/feed/ts/src/provider.test.mts': '' });
    expect((await checkModule(join(root, 'modules', 'feed'))).filter((f) => f.file.startsWith('ts/src')).map((f) => [f.file, f.rule])).toEqual([
      ['ts/src/provider.test.mts', 'tests.beside-source'],
    ]);
  });

  it('fails a tests folder at the module root', async () => {
    const root = await feedWithOldTests();
    const io = capture();
    expect(await main(['module', 'check', 'feed'], { cwd: root })).toBe(1);
    expect(io.out.join('')).toContain('modules/feed/tests tests.root tests/ at the module root is the old layout;');
    expect(await checkModule(join(root, 'modules', 'feed'))).toEqual([
      {
        file: 'tests',
        rule: 'tests.root',
        message: 'tests/ at the module root is the old layout; TS tests go in ts/tests/<tier>/, Python tests in py/tests/<tier>/, data in fixtures/ (spec 2.4)',
      },
    ]);
  });

  it('requires only the entry file of the Python surface of a ts module', async () => {
    const root = await tmpDir();
    const pkg = 'modules/verify/py/src/launchwright/verify';
    await put(root, {
      'modules/verify/module.toml': 'name = "verify"\nrole = "ts"\nlanguages = ["ts", "py"]\n\n[surface]\npy = ["verify_token"]\n',
      'modules/verify/py/pyproject.toml': '[project]\nname = "launchwright-verify"\n',
      [`${pkg}/__init__.py`]: '__all__ = ["verify_token"]\n\ndef verify_token() -> None: ...\n',
    });
    const required = async () => (await checkModule(join(root, 'modules', 'verify'))).filter((f) => f.rule === 'py.required').map((f) => f.file);
    expect(await required()).toEqual([]);
    await put(root, { 'modules/verify/module.toml': 'name = "verify"\nrole = "shared"\nlanguages = ["ts", "py"]\n' });
    expect(await required()).toEqual([`py/src/launchwright/verify/provider.py`, `py/src/launchwright/verify/settings.py`]);
  });

  it('reports a bad key of the dev table in module.toml', async () => {
    const root = await feedWithOldTests();
    const manifest = join(root, 'modules', 'feed', 'module.toml');
    await writeFile(manifest, `${await readFile(manifest, 'utf8')}\n[dev.processes.echo]\nruntime = "ruby"\ncommand = "echo"\n`);
    const io = capture();
    expect(await main(['module', 'check', 'feed'], { cwd: root })).toBe(1);
    expect(io.out.join('')).toContain('modules/feed/module.toml manifest.dev [dev.processes.echo].runtime must be one of "node", "python"\n');
  });
});

/**
 * The contract suite runs of the fixture modules. They are test files, so the fixture tree holds
 * none of them: a test runner would collect them. `beforeAll` writes them into a copy of the tree.
 */
const CONTRACT_RUNS: Record<string, string> = {
  'good/ts/tests/contract/store.test.mts': [
    "import { runContract } from '@launchwrighthq/kernel/testing';",
    "import { FakeStore } from '../../src/drivers/store/fake.mts';",
    "import { MemoryStore } from '../../src/drivers/store/memory.mts';",
    'runContract(storeContract, () => new FakeStore());',
    'runContract(storeContract, () => new MemoryStore());',
  ].join('\n'),
  // A suite wrapper that a module exports for projects counts as a run.
  'good/ts/tests/contract/sink.test.mts': "import { FakeSink } from '../../src/extra/drivers/sink/fake.mts';\nrunSinkContract(() => new FakeSink());",
  'no-contract/ts/tests/contract/store.test.mts': [
    "import { FakeStore } from '../../src/drivers/store/fake.mts';",
    'runContract(storeContract, () => new FakeStore());',
  ].join('\n'),
  // FakeStore runs through the helper ts/tests/support/worlds.mts, MemoryStore by name. A unit test
  // and a comment that name RedisStore, and a Python comment that names MemoryStore, give no entry.
  'no-suite/ts/tests/support/worlds.mts': "import { FakeStore } from '../../src/drivers/store/fake.mts';\nexport const fakeWorld = () => new FakeStore();",
  'no-suite/ts/tests/contract/store.test.mts': [
    '// RedisStore has no run.',
    "import { MemoryStore } from '../../src/index.mts';",
    "import { fakeWorld } from '../support/worlds.mts';",
    'runContract(storeContract, fakeWorld);',
    'runContract(storeContract, () => new MemoryStore());',
  ].join('\n'),
  'no-suite/ts/tests/unit/redis.test.mts': "import { RedisStore } from '../../src/index.mts';\nnew RedisStore();",
  'no-suite/py/tests/contract/test_store.py': [
    '# MemoryStore has no run.',
    'from launchwright.no_suite.drivers.store.fake import FakeStore',
    'test_fake_contract = contract_tests(STORE, FakeStore)',
  ].join('\n'),
};

let framework = fileURLToPath(new URL('../../../fixtures/framework', import.meta.url));
const mod = (name: string) => join(framework, 'modules', name);

beforeAll(async () => {
  const copy = await mkdtemp(join(tmpdir(), 'lw-module-check-'));
  await cp(framework, copy, { recursive: true });
  for (const [path, text] of Object.entries(CONTRACT_RUNS)) {
    const file = join(copy, 'modules', path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `${text}\n`);
  }
  framework = copy;
});

describe('checkModule', () => {
  it('passes a valid module with TS, Python, drivers and a submodule', async () => {
    expect(await checkModule(mod('good'))).toEqual([]);
  });

  it('passes a module with no TS and no Python side', async () => {
    expect(await checkModule(mod('kernel'))).toEqual([]);
  });

  it('fails layout.folder for a src/helpers/ folder', async () => {
    expect(await checkModule(mod('bad-folder'))).toEqual([
      { file: 'ts/src/helpers', rule: 'layout.folder', message: expect.stringContaining('helpers') },
    ]);
  });

  it('fails layout.file for a top-level src file outside 2.24.1', async () => {
    expect(await checkModule(mod('bad-file'))).toEqual([
      { file: 'ts/src/utils.mts', rule: 'layout.file', message: expect.stringContaining('utils.mts') },
    ]);
  });

  it('fails layout.required for a missing provider.mts and README.md', async () => {
    const findings = await checkModule(mod('no-provider'));
    expect(findings.map((f) => [f.file, f.rule])).toEqual([
      ['README.md', 'layout.required'],
      ['ts/src/provider.mts', 'layout.required'],
    ]);
  });

  it('fails driver.contract for a driver folder without contract.mts', async () => {
    expect(await checkModule(mod('no-contract'))).toEqual([
      { file: 'ts/src/drivers/store/contract.mts', rule: 'driver.contract', message: expect.any(String) },
    ]);
  });

  it('fails driver.fake for a driver folder without fake.mts', async () => {
    expect(await checkModule(mod('no-fake'))).toEqual([
      { file: 'ts/src/drivers/store/fake.mts', rule: 'driver.fake', message: expect.any(String) },
    ]);
  });

  it('checks a submodule with the same shape, one level deep', async () => {
    const findings = await checkModule(mod('bad-submodule'));
    expect(findings.map((f) => [f.file, f.rule])).toEqual([
      ['ts/src/extra/drivers/sink/fake.mts', 'driver.fake'],
      ['ts/src/extra/helpers', 'layout.folder'],
    ]);
  });

  it('fails py.required for a missing settings.py', async () => {
    expect(await checkModule(mod('no-settings'))).toEqual([
      { file: 'py/src/launchwright/no_settings/settings.py', rule: 'py.required', message: expect.any(String) },
    ]);
  });

  it('fails imports.boundary for a module outside requires and peers, and imports.exports for a path outside exports', async () => {
    const findings = await checkModule(mod('bad-import'));
    expect(findings.map((f) => [f.file, f.rule, f.message.split(',')[0]])).toEqual([
      ['py/src/launchwright/bad_import/__init__.py', 'imports.boundary', 'imports launchwright.bad_file'],
      ['py/src/launchwright/bad_import/drivers/store/fake.py', 'driver.fake', 'driver kind store has no fake.py'],
      ['py/src/launchwright/bad_import/helpers', 'layout.folder', 'folder helpers is not allowed here; use services'],
      ['ts/src/index.mts', 'imports.boundary', 'imports @launchwrighthq/bad-file'],
      ['ts/src/index.mts', 'imports.exports', 'imports @launchwrighthq/good/hidden'],
    ]);
  });

  it('fails manifest.match when module.toml contributes and the code disagree, both ways', async () => {
    const findings = await checkModule(mod('bad-manifest'));
    expect(findings.map((f) => [f.file, f.message])).toEqual([
      ['module.toml', '[contributes] tables lists bad-manifest.listed, which the code does not define'],
      ['module.toml', '[contributes] permissions lists bad.read, which the code does not define'],
      ['module.toml', '[contributes] commands lists lw bad, which no commands/*.command.mts defines'],
      ['module.toml', '[contributes] commands lists lw-bad, which py/pyproject.toml [project.scripts] does not define'],
      ['ts/src/commands/other.command.mts', 'defines command lw other, which module.toml [contributes] commands does not list'],
      ['ts/src/permissions.mts', 'defines permission bad.write, which module.toml [contributes] permissions does not list'],
      ['ts/src/schema.mts', 'defines table bad-manifest.extra, which module.toml [contributes] tables does not list'],
    ]);
    expect(findings.every((f) => f.rule === 'manifest.match')).toBe(true);
  });

  it('fails driver.suite for a TS and a Python driver that no contract suite run reaches', async () => {
    expect(await checkModule(mod('no-suite'))).toEqual([
      {
        file: 'py/src/launchwright/no_suite/drivers/store/memory.py',
        rule: 'driver.suite',
        message: 'driver memory of kind store has no contract suite entry; run it through a contract_tests call in py/tests/',
      },
      {
        file: 'ts/src/drivers/store/redis.mts',
        rule: 'driver.suite',
        message: 'driver redis of kind store has no contract suite entry; run it through a runContract call in tests/',
      },
    ]);
  });

  it('fails manifest.match for a listed console page with no file and a page file that is not listed', async () => {
    expect(await checkModule(mod('bad-console'))).toEqual([
      { file: 'module.toml', rule: 'manifest.match', message: '[contributes] console lists ghost, which the code does not define' },
      {
        file: 'ts/src/console/extra/orphan.page.tsx',
        rule: 'manifest.match',
        message: 'defines page orphan, which module.toml [contributes] console does not list',
      },
    ]);
  });

  it('fails layout.required when module.toml is missing', async () => {
    expect(await checkModule(mod('no-manifest'))).toEqual([
      { file: 'module.toml', rule: 'layout.required', message: expect.any(String) },
    ]);
  });
});

describe('checkModule with a broken manifest', () => {
  it('fails manifest.invalid when module.toml does not parse', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-mod-'));
    await writeFile(join(dir, 'module.toml'), 'name = \n');
    await writeFile(join(dir, 'README.md'), '# x\n');
    expect(await checkModule(dir)).toEqual([
      { file: 'module.toml', rule: 'manifest.invalid', message: expect.stringContaining('not valid TOML') },
    ]);
  });
});

describe('lw module check on the fixture framework', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function capture() {
    const out: string[] = [];
    const err: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      out.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
      err.push(String(chunk));
      return true;
    });
    return { out, err };
  }

  it('exits 0 for valid modules named on the command line', async () => {
    const io = capture();
    const code = await main(['module', 'check', 'good', 'kernel'], { cwd: join(framework, 'modules', 'good') });
    expect(io.err.join('')).toBe('');
    expect(code).toBe(0);
  });

  it('prints "path rule message" lines and exits 1 on findings', async () => {
    const io = capture();
    const code = await main(['module', 'check'], { cwd: framework });
    expect(code).toBe(1);
    const lines = io.out.join('').split('\n');
    expect(lines).toContain(
      'modules/bad-folder/ts/src/helpers layout.folder ' +
        (await checkModule(mod('bad-folder')))[0]!.message,
    );
    expect(lines.some((l) => l.startsWith('modules/no-fake/ts/src/drivers/store/fake.mts driver.fake '))).toBe(true);
    expect(lines.some((l) => l.startsWith('modules/good/'))).toBe(false);
  });

  it('exits 2 for an unknown module name', async () => {
    const io = capture();
    const code = await main(['module', 'check', 'nope'], { cwd: framework });
    expect(code).toBe(2);
    expect(io.err.join('')).toContain('nope');
  });

  it('exits 2 outside the framework and names the file it looked for', async () => {
    const io = capture();
    const cwd = await mkdtemp(join(tmpdir(), 'lw-cli-'));
    const code = await main(['module', 'check'], { cwd });
    expect(code).toBe(2);
    expect(io.err.join('')).toBe(`no modules/kernel/module.toml found from ${cwd} upward\n`);
  });
});
