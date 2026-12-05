import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { makeContractCommand, makeFixtureCommand, makeTestCommand, type MakeOptions } from '../../../src/commands/make-test.command.mts';
import { checkTestAnatomy, compareContractNames } from '../../../src/services/anatomy.mts';
import { fakeClock } from '../../../src/services/fake-clock.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';
import { runSandbox } from '../../support/sandbox.mts';
import { writeTree } from '../../support/tree.mts';

const REPO = fileURLToPath(new URL('../../../../../../', import.meta.url));

const KEYS = [
  "export const KEY_PREFIX = 'cache:';",
  'export type Key = string;',
  'export function keyFor(name: string): Key {',
  '  return `${KEY_PREFIX}${name}`;',
  '}',
  '',
].join('\n');

const PROVIDER = [
  "import { provider } from '@launchwrighthq/kernel';",
  '',
  "export const cacheProvider = provider({ name: 'cache', register: () => undefined });",
  '',
].join('\n');

function io(): { opts: (root: string) => MakeOptions; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, opts: (root) => ({ cwd: root, here: root, out: (l) => out.push(l), err: (l) => err.push(l), clock: fakeClock('2026-11-12T08:00:00Z') }) };
}

async function framework(files: Record<string, string>): Promise<string> {
  const root = await tmpDir();
  await writeTree(root, { 'pnpm-workspace.yaml': 'packages:\n  - modules/*/ts\n', 'modules/kernel/module.toml': 'name = "kernel"\n', ...files });
  return root;
}

describe('make:test', () => {
  it('writes keys.test.mts at the mirror path', async () => {
    const root = await framework({
      'modules/cache/module.toml': 'name = "cache"\n\n[contributes]\nproviders = ["cacheProvider"]\n',
      'modules/cache/ts/src/provider.mts': PROVIDER,
      'modules/cache/ts/src/services/keys.mts': KEYS,
    });
    const run = io();
    expect(await makeTestCommand.run(['modules/cache/ts/src/services/keys.mts'], run.opts(root))).toBe(0);
    expect(run.out).toEqual(['wrote modules/cache/ts/tests/unit/services/keys.test.mts']);
    const text = await readFile(join(root, 'modules/cache/ts/tests/unit/services/keys.test.mts'), 'utf8');
    expect(text).toBe(
      [
        "import { CLOCK, createApp } from '@launchwrighthq/kernel';",
        "import { fakeClock } from '@launchwrighthq/testing';",
        "import { describe, expect, it } from 'vitest';",
        "import { cacheProvider } from '../../../src/provider.mts';",
        "import { KEY_PREFIX, keyFor } from '../../../src/services/keys.mts';",
        '',
        '/** The app of these tests: the module providers and a fake clock. Bind a fake driver with app.instance. */',
        'function testApp() {',
        '  const app = createApp({ providers: [cacheProvider], config: {} });',
        '  app.instance(CLOCK, fakeClock());',
        '  return app;',
        '}',
        '',
        "describe('KEY_PREFIX', () => {",
        "  it('states one behaviour of KEY_PREFIX', () => {",
        '    const app = testApp();',
        "    expect({ app, KEY_PREFIX }).toEqual({ result: 'replace with one behaviour of KEY_PREFIX' });",
        '  });',
        '});',
        '',
        "describe('keyFor', () => {",
        "  it('states one behaviour of keyFor', () => {",
        '    const app = testApp();',
        "    expect({ app, keyFor }).toEqual({ result: 'replace with one behaviour of keyFor' });",
        '  });',
        '});',
        '',
      ].join('\n'),
    );

    const eslint = new ESLint({ cwd: REPO, overrideConfigFile: join(REPO, 'eslint.config.mjs') });
    const [lint] = await eslint.lintText(text, { filePath: join(REPO, 'modules/cache/ts/tests/unit/services/keys.test.mts') });
    expect(lint?.messages ?? []).toEqual([]);

    const sandbox = await runSandbox({
      'module.toml': 'name = "cache"\n\n[contributes]\nproviders = ["cacheProvider"]\n',
      'ts/src/provider.mts': PROVIDER,
      'ts/src/services/keys.mts': KEYS,
      'ts/tests/unit/services/keys.test.mts': text,
    });
    expect(sandbox.code).toBe(1);
    expect(sandbox.files.get('ts/tests/unit/services/keys.test.mts')?.failures).toHaveLength(2);
    expect(sandbox.output).toContain('replace with one behaviour of keyFor');
  });

  it('writes test_placement.py for a Python source', async () => {
    const root = await framework({
      'modules/gpu/module.toml': 'name = "gpu"\n',
      'modules/gpu/py/src/launchwright/gpu/services/placement.py': [
        'MAX_GPUS = 8',
        '',
        'class Placement:',
        '    pass',
        '',
        'async def place(job: str) -> Placement:',
        '    return Placement()',
        '',
        'def _score() -> int:',
        '    return 1',
        '',
      ].join('\n'),
    });
    const run = io();
    expect(await makeTestCommand.run(['modules/gpu/py/src/launchwright/gpu/services/placement.py'], run.opts(root))).toBe(0);
    expect(run.out).toEqual(['wrote modules/gpu/py/tests/unit/services/test_placement.py']);
    expect(await readFile(join(root, 'modules/gpu/py/tests/unit/services/test_placement.py'), 'utf8')).toBe(
      [
        '"""Tests of launchwright.gpu.services.placement."""',
        '',
        'from launchwright.gpu.services.placement import MAX_GPUS, Placement, place',
        '',
        '',
        'def test_states_one_behaviour_of_max_gpus() -> None:',
        '    assert {"MAX_GPUS": MAX_GPUS} == {"result": "replace with one behaviour of MAX_GPUS"}',
        '',
        '',
        'def test_states_one_behaviour_of_placement() -> None:',
        '    assert {"Placement": Placement} == {"result": "replace with one behaviour of Placement"}',
        '',
        '',
        'def test_states_one_behaviour_of_place() -> None:',
        '    assert {"place": place} == {"result": "replace with one behaviour of place"}',
        '',
      ].join('\n'),
    );
  });

  it('adds each driver of a kind to the one contract test with --tier contract', async () => {
    const root = await framework({
      'modules/mail/module.toml': 'name = "mail"\n',
      'modules/mail/ts/src/drivers/transport/smtp.mts': 'export class SmtpTransportDriver {}\n',
      'modules/mail/ts/src/drivers/transport/ses.mts': 'export class SesTransportDriver {}\n',
    });
    const run = io();
    expect(await makeTestCommand.run(['modules/mail/ts/src/drivers/transport/smtp.mts', '--tier', 'contract'], run.opts(root))).toBe(0);
    expect(await makeTestCommand.run(['modules/mail/ts/src/drivers/transport/ses.mts', '--tier=contract'], run.opts(root))).toBe(0);
    expect(await makeTestCommand.run(['modules/mail/ts/src/drivers/transport/ses.mts', '--tier=contract'], run.opts(root))).toBe(0);
    expect(run.out).toEqual(['wrote modules/mail/ts/tests/contract/transport.test.mts', 'updated modules/mail/ts/tests/contract/transport.test.mts']);
    expect(await readFile(join(root, 'modules/mail/ts/tests/contract/transport.test.mts'), 'utf8')).toBe(
      [
        "import { runContract } from '@launchwrighthq/kernel/testing';",
        "import { SmtpTransportDriver } from '../../src/drivers/transport/smtp.mts';",
        "import { transportContract } from '../../src/testing/contract.mts';",
        "import { SesTransportDriver } from '../../src/drivers/transport/ses.mts';",
        '',
        'runContract(transportContract, () => new SmtpTransportDriver());',
        'runContract(transportContract, () => new SesTransportDriver());',
        '',
      ].join('\n'),
    );
  });

  it('merges a Python driver into the contract test with sorted imports and every driver named', async () => {
    const root = await framework({
      'modules/mail/module.toml': 'name = "mail"\n',
      'modules/mail/py/src/launchwright/mail/__init__.py': '',
      'modules/mail/py/src/launchwright/mail/drivers/transport/fake.py': 'class FakeTransportDriver:\n    pass\n',
      'modules/mail/py/src/launchwright/mail/drivers/transport/ses.py': 'class SesTransportDriver:\n    pass\n',
    });
    const run = io();
    expect(await makeContractCommand.run(['mail.transport'], run.opts(root))).toBe(0);
    expect(await makeTestCommand.run(['modules/mail/py/src/launchwright/mail/drivers/transport/ses.py', '--tier', 'contract'], run.opts(root))).toBe(0);
    expect(await readFile(join(root, 'modules/mail/py/tests/contract/test_transport.py'), 'utf8')).toBe(
      [
        '"""The transport contract on each driver of the kind.',
        '',
        'Drivers: FakeTransportDriver, SesTransportDriver.',
        '"""',
        '',
        'from launchwright.kernel.testing import contract_tests',
        'from launchwright.mail.drivers.transport.fake import FakeTransportDriver',
        'from launchwright.mail.drivers.transport.ses import SesTransportDriver',
        'from launchwright.mail.testing.contract import TRANSPORT_CONTRACT',
        '',
        'test_fake = contract_tests(TRANSPORT_CONTRACT, FakeTransportDriver)',
        'test_ses = contract_tests(TRANSPORT_CONTRACT, SesTransportDriver)',
        '',
      ].join('\n'),
    );
  });

  it('writes the test of a project file at the app path or in tests/ at the project root', async () => {
    const root = await tmpDir();
    await writeTree(root, { 'launchwright.config.ts': 'export default {};\n', 'apps/api/src/routes.mts': KEYS, 'scripts/seed.mts': KEYS });
    const run = io();
    expect(await makeTestCommand.run(['apps/api/src/routes.mts'], run.opts(root))).toBe(0);
    expect(await makeTestCommand.run(['scripts/seed.mts', '--tier', 'integration'], run.opts(root))).toBe(0);
    expect(run.out).toEqual(['wrote apps/api/tests/unit/routes.test.mts', 'wrote tests/integration/scripts/seed.test.mts']);
    expect(await readFile(join(root, 'tests/integration/scripts/seed.test.mts'), 'utf8')).toContain("import { KEY_PREFIX, keyFor } from '../../../scripts/seed.mts';");
  });

  it('refuses a source outside a src folder and a test that exists', async () => {
    const root = await framework({ 'modules/cache/module.toml': 'name = "cache"\n', 'modules/cache/ts/src/services/keys.mts': KEYS, 'modules/cache/README.md': '' });
    const run = io();
    expect(await makeTestCommand.run(['modules/cache/README.md'], run.opts(root))).toBe(2);
    expect(await makeTestCommand.run(['modules/cache/ts/src/services/nope.mts'], run.opts(root))).toBe(2);
    expect(await makeTestCommand.run(['modules/cache/ts/src/services/keys.mts'], run.opts(root))).toBe(0);
    expect(await makeTestCommand.run(['modules/cache/ts/src/services/keys.mts'], run.opts(root))).toBe(2);
    expect(run.err).toEqual([
      'lw make:test: modules/cache/README.md is not under a src/ folder; name a source file such as modules/<m>/ts/src/services/<name>.mts',
      'lw make:test: modules/cache/ts/src/services/nope.mts does not exist',
      'lw make:test: modules/cache/ts/tests/unit/services/keys.test.mts exists; fill it in or remove it first',
    ]);
  });
});

describe('make:contract', () => {
  it('refuses an unknown flag with exit 2 and the usage, and writes nothing', async () => {
    const root = await framework({ 'modules/mail/module.toml': 'name = "mail"\n' });
    const run = io();
    expect(await makeContractCommand.run(['mail.transport', '--tier', 'contract'], run.opts(root))).toBe(2);
    expect(run.err).toHaveLength(1);
    expect(run.err[0]).toMatch(/^lw make:contract: Unknown option '--tier'.*; usage: lw make:contract <module>\.<kind>, for example lw make:contract mail\.transport$/);
    expect(run.out).toEqual([]);
  });

  it('writes the cases file, both suites and the fake driver binding', async () => {
    const root = await framework({
      'modules/mail/module.toml': 'name = "mail"\n',
      'modules/mail/ts/src/drivers/transport/contract.mts': "export const SPEC_VERSION = '2';\nexport type TransportDriver = { name: string };\n",
      'modules/mail/ts/src/drivers/transport/fake.mts': 'export class FakeTransportDriver {}\n',
      'modules/mail/py/src/launchwright/mail/__init__.py': '',
      'modules/mail/py/src/launchwright/mail/drivers/transport/fake.py': '',
    });
    const run = io();
    expect(await makeContractCommand.run(['mail.transport'], run.opts(root))).toBe(0);
    expect(run.out).toEqual([
      'wrote modules/mail/fixtures/contract/transport.cases.json',
      'wrote modules/mail/ts/src/testing/contract.mts',
      'wrote modules/mail/ts/tests/contract/transport.test.mts',
      'wrote modules/mail/py/src/launchwright/mail/testing/contract.py',
      'wrote modules/mail/py/tests/contract/test_transport.py',
    ]);
    const dir = join(root, 'modules', 'mail');
    const read = (path: string): Promise<string> => readFile(join(dir, path), 'utf8');
    expect(JSON.parse(await read('fixtures/contract/transport.cases.json'))).toEqual({
      kind: 'mail.transport',
      specVersion: '2',
      cases: [{ name: 'states the first behaviour of every transport driver' }],
    });
    expect(await read('ts/src/testing/contract.mts')).toContain("export const transportContract = defineContract<TransportDriver>('mail.transport', TRANSPORT_SPEC_VERSION, [");
    expect(await read('ts/tests/contract/transport.test.mts')).toContain('runContract(transportContract, () => new FakeTransportDriver());');
    expect(await read('py/src/launchwright/mail/testing/contract.py')).toContain('TRANSPORT_CONTRACT = define_contract(');
    expect(await read('py/tests/contract/test_transport.py')).toContain('test_fake = contract_tests(TRANSPORT_CONTRACT, FakeTransportDriver)');
    expect(compareContractNames(dir)).toEqual([]);
    expect(checkTestAnatomy(dir, 'module')).toEqual([]);

    expect(await makeContractCommand.run(['mail.inbox'], run.opts(root))).toBe(0);
    const suite = await read('ts/src/testing/contract.mts');
    expect(suite.match(/import \{ defineContract \}/g)).toHaveLength(1);
    expect(suite).toContain("export const inboxContract = defineContract('mail.inbox', '1', [");
    expect(compareContractNames(dir)).toEqual([]);

    expect(await makeContractCommand.run(['mail.transport'], run.opts(root))).toBe(2);
    expect(run.err).toEqual(['lw make:contract: modules/mail/fixtures/contract/transport.cases.json exists; add the case to that file']);
  });

  it('reads the cases through moduleFixture and ships fixtures/contract in both packages', async () => {
    const root = await framework({
      'modules/mail/module.toml': 'name = "mail"\n',
      'modules/mail/ts/package.json': '{\n  "name": "@launchwrighthq/mail",\n  "scripts": {\n    "test": "x"\n  }\n}\n',
      'modules/mail/ts/src/drivers/transport/fake.mts': 'export class FakeTransportDriver {}\n',
      'modules/mail/py/pyproject.toml': '[tool.hatch.build.targets.wheel]\npackages = ["src/launchwright"]\n\n[tool.uv.sources]\n',
      'modules/mail/py/src/launchwright/mail/__init__.py': '',
    });
    const run = io();
    expect(await makeContractCommand.run(['mail.transport'], run.opts(root))).toBe(0);
    expect(run.out.filter((l) => l.startsWith('updated '))).toEqual(['updated modules/mail/ts/package.json', 'updated modules/mail/py/pyproject.toml']);
    const read = (path: string): Promise<string> => readFile(join(root, 'modules', 'mail', path), 'utf8');
    expect(await read('ts/src/testing/contract.mts')).toContain("], { casesFile: moduleFixture(import.meta.url, 'contract/transport.cases.json') });");
    expect(await read('py/src/launchwright/mail/testing/contract.py')).toContain('CASES = module_fixture("launchwright.mail", "contract")');
    expect(JSON.parse(await read('ts/package.json'))).toEqual({ name: '@launchwrighthq/mail', launchwright: { fixtures: ['contract'] }, scripts: { test: 'x' } });
    expect(await read('py/pyproject.toml')).toBe(
      '[tool.hatch.build.targets.wheel]\npackages = ["src/launchwright"]\n\n[tool.hatch.build.targets.wheel.force-include]\n"../fixtures/contract" = "launchwright/mail/fixtures/contract"\n\n[tool.uv.sources]\n',
    );

    expect(await makeContractCommand.run(['mail.inbox'], run.opts(root))).toBe(0);
    expect(run.out.filter((l) => l.startsWith('updated ') && !l.includes('/testing/'))).toHaveLength(2);
  });
});

describe('make:fixture', () => {
  it('writes an empty recorded file in the folder of the driver', async () => {
    const root = await framework({
      'modules/payments/module.toml': 'name = "payments"\n',
      'modules/payments/ts/src/drivers/payment/stripe.mts': '',
    });
    const run = io();
    expect(await makeFixtureCommand.run(['http', 'stripe', 'refund-partial'], run.opts(root))).toBe(0);
    expect(run.out).toEqual(['wrote modules/payments/fixtures/http/stripe/refund-partial.json']);
    expect(JSON.parse(await readFile(join(root, 'modules/payments/fixtures/http/stripe/refund-partial.json'), 'utf8'))).toEqual({
      format: 1,
      driver: 'stripe',
      recorded: '2026-11-12',
      exchanges: [],
    });
    expect(await makeFixtureCommand.run(['http', 'paypal', 'refund'], run.opts(root))).toBe(2);
    expect(run.err).toEqual(['lw make:fixture: no module has a driver paypal; run it inside the module folder, or name a driver of drivers/<kind>/<driver>.mts']);
  });
});
