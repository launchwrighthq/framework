import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkTestAnatomy, compareContractNames } from '../../../src/services/anatomy.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';
import { writeTree } from '../../support/tree.mts';

const CASES = {
  kind: 'mail.transport',
  specVersion: '1',
  cases: [
    { name: 'sends a plain text message' },
    { name: 'reports a bounce as a normalized event', input: { bounce: 'hard' }, expect: { type: 'bounced' } },
  ],
};

const TS_SUITE = [
  "import { defineContract } from '@launchwrighthq/kernel/testing';",
  '',
  "export const transportContract = defineContract('mail.transport', '1', [",
  "  { name: 'sends a plain text message', run() {} },",
  "], { casesFile: new URL('../../../fixtures/contract/transport.cases.json', import.meta.url) });",
  '',
].join('\n');

const PY_SUITE = (names: string[]): string =>
  [
    'from launchwright.kernel.testing import ContractCase, define_contract',
    '',
    'TRANSPORT_CONTRACT = define_contract(',
    '    "mail.transport",',
    '    "1",',
    `    [${names.map((n) => `ContractCase[Driver]("${n}", _run)`).join(', ')}],`,
    ')',
    '',
  ].join('\n');

/** A module in the testing anatomy: tier folders, support/, fixtures/ and one contract kind. */
function mailModule(): Record<string, string> {
  return {
    'pnpm-workspace.yaml': 'packages:\n  - modules/*/ts\n',
    'modules/mail/module.toml': 'name = "mail"\n',
    'modules/mail/ts/package.json': '{ "name": "@x/mail" }\n',
    'modules/mail/ts/src/services/keys.mts': 'export const keys = 1;\n',
    'modules/mail/ts/src/testing/contract.mts': TS_SUITE,
    'modules/mail/ts/tests/unit/services/keys.test.mts': '',
    'modules/mail/ts/tests/unit/pages/home.dom.test.tsx': '',
    'modules/mail/ts/tests/contract/transport.test.mts': '',
    'modules/mail/ts/tests/support/smtp-server.mts': '',
    'modules/mail/ts/tests/vitest.plugins.mts': '',
    'modules/mail/py/pyproject.toml': '[project]\nname = "launchwright-mail"\ndependencies = ["psycopg[binary]>=3.2"]\n',
    'modules/mail/py/src/launchwright/mail/__init__.py': '',
    'modules/mail/py/src/launchwright/mail/services/placement.py': '',
    'modules/mail/py/src/launchwright/mail/testing/contract.py': PY_SUITE(['sends a plain text message']),
    'modules/mail/py/tests/conftest.py': '',
    'modules/mail/py/tests/unit/services/test_placement.py': '',
    'modules/mail/py/tests/contract/test_transport.py': '',
    'modules/mail/py/tests/support/smtp_server.py': '',
    'modules/mail/fixtures/contract/transport.cases.json': JSON.stringify(CASES),
    'modules/mail/fixtures/http/smtp/send-plain.json': '{}',
  };
}

async function mail(extra: Record<string, string> = {}): Promise<string> {
  const root = await tmpDir();
  await writeTree(root, { ...mailModule(), ...extra });
  return join(root, 'modules', 'mail');
}

describe('checkTestAnatomy', () => {
  it('passes a module that follows the testing anatomy', async () => {
    expect(checkTestAnatomy(await mail(), 'module')).toEqual([]);
  });

  it('names the expected folder for a misplaced test', async () => {
    const dir = await mail({
      'modules/mail/ts/tests/services/keys.test.mts': '',
      'modules/mail/py/tests/test_placement.py': '',
      'modules/mail/ts/tests/unit/services/clock.test.ts': '',
    });
    expect(checkTestAnatomy(dir, 'module')).toEqual([
      {
        file: 'py/tests/test_placement.py',
        rule: 'tests.misplaced',
        level: 'error',
        message: 'this test file is outside a tier folder; move it to py/tests/unit/services/test_placement.py (spec 2.4, 2.6)',
      },
      {
        file: 'ts/tests/services/keys.test.mts',
        rule: 'tests.misplaced',
        level: 'error',
        message: 'this test file is outside a tier folder; move it to ts/tests/unit/services/keys.test.mts (spec 2.4, 2.6)',
      },
      {
        file: 'ts/tests/unit/services/clock.test.ts',
        rule: 'tests.suffix',
        level: 'error',
        message: 'a TS test file ends in .test.mts, or .dom.test.tsx for jsdom; rename it to ts/tests/unit/services/clock.test.mts (spec 2.6)',
      },
    ]);
  });

  it('fails a tests folder at the module root', async () => {
    const findings = checkTestAnatomy(await mail({ 'modules/mail/tests/unit/keys.test.mts': '' }), 'module');
    expect(findings).toEqual([
      {
        file: 'tests',
        rule: 'tests.root',
        level: 'error',
        message: 'tests/ at the module root is the old layout; TS tests go in ts/tests/<tier>/, Python tests in py/tests/<tier>/, data in fixtures/ (spec 2.4)',
      },
    ]);
  });

  it('names the expected path of a test file anywhere in the module', async () => {
    const dir = await mail({
      'modules/mail/keys.test.mts': '',
      'modules/mail/ts/keys.test.mts': '',
      'modules/mail/ts/test/keys.test.ts': '',
      'modules/mail/ts/src/services/keys.test.mts': '',
      'modules/mail/py/scripts/test_placement.py': '',
      'modules/mail/ts/tests/unit/checkout.e2e.mts': '',
      'modules/mail/ts/tests/unit/pages/menu.dom.test.mts': '',
      'modules/mail/fixtures/golden/sample.test.mts': '',
    });
    expect(checkTestAnatomy(dir, 'module').map((f) => [f.file, f.rule, f.message])).toEqual([
      ['keys.test.mts', 'tests.misplaced', 'this test file is outside a tests/<tier>/ folder; move it to ts/tests/unit/services/keys.test.mts (spec 2.4, 2.5)'],
      ['py/scripts/test_placement.py', 'tests.misplaced', 'this test file is outside a tests/<tier>/ folder; move it to py/tests/unit/services/test_placement.py (spec 2.4, 2.5)'],
      ['ts/keys.test.mts', 'tests.misplaced', 'this test file is outside a tests/<tier>/ folder; move it to ts/tests/unit/services/keys.test.mts (spec 2.4, 2.5)'],
      ['ts/src/services/keys.test.mts', 'tests.beside-source', 'tests sit in tests/, never beside the source; move it to ts/tests/unit/services/keys.test.mts (spec 2.5)'],
      ['ts/test/keys.test.ts', 'tests.misplaced', 'this test file is outside a tests/<tier>/ folder; move it to ts/tests/unit/services/keys.test.mts (spec 2.4, 2.5)'],
      ['ts/tests/unit/checkout.e2e.mts', 'tests.misplaced', 'e2e tests live in tests/e2e/; move it to ts/tests/e2e/checkout.e2e.mts (spec 2.6)'],
      ['ts/tests/unit/pages/menu.dom.test.mts', 'tests.suffix', 'a TS test file ends in .test.mts, or .dom.test.tsx for jsdom; rename it to ts/tests/unit/pages/menu.dom.test.tsx (spec 2.6)'],
    ]);
  });

  it('fails a test file in support/, which lw test never runs', async () => {
    const dir = await mail({ 'modules/mail/ts/tests/support/keys.test.mts': '', 'modules/mail/py/tests/support/test_hidden.py': '' });
    expect(checkTestAnatomy(dir, 'module').map((f) => [f.file, f.rule, f.message])).toEqual([
      ['py/tests/support/test_hidden.py', 'tests.misplaced', 'this test file is in support/, which lw test never runs; move it to py/tests/unit/test_hidden.py (spec 2.4, 2.6)'],
      ['ts/tests/support/keys.test.mts', 'tests.misplaced', 'this test file is in support/, which lw test never runs; move it to ts/tests/unit/services/keys.test.mts (spec 2.4, 2.6)'],
    ]);
  });

  it('fails a Python test file named <module>_test.py', async () => {
    const dir = await mail({ 'modules/mail/py/tests/unit/services/placement_test.py': '' });
    expect(checkTestAnatomy(dir, 'module').map((f) => [f.file, f.rule, f.message])).toEqual([
      ['py/tests/unit/services/placement_test.py', 'tests.suffix', 'a Python test file is named test_<module>.py; rename it to py/tests/unit/services/test_placement.py (spec 2.6)'],
    ]);
  });

  it('fails a conftest.py in fixtures/ of a module and of a project', async () => {
    const dir = await mail({ 'modules/mail/fixtures/conftest.py': '', 'modules/mail/fixtures/http/conftest.py': '' });
    const root = await tmpDir();
    await writeTree(root, { 'launchwright.config.ts': 'export default {};\n', 'fixtures/conftest.py': '' });
    const message = 'fixtures/ holds data only; move the pytest fixtures to the conftest.py of the tests/ folder (spec 2.4 rule 6)';
    expect([...checkTestAnatomy(dir, 'module'), ...checkTestAnatomy(root, 'project')].map((f) => [f.file, f.rule, f.message])).toEqual([
      ['fixtures/conftest.py', 'tests.fixtures-code', message],
      ['fixtures/http/conftest.py', 'tests.fixtures-code', message],
      ['fixtures/conftest.py', 'tests.fixtures-code', message],
    ]);
  });

  it('fails a second helper folder name', async () => {
    const dir = await mail({ 'modules/mail/ts/tests/helpers/db.mts': '', 'modules/mail/py/tests/utils/db.py': '', 'modules/mail/ts/tests/unit/make-user.mts': '' });
    expect(checkTestAnatomy(dir, 'module')).toEqual([
      {
        file: 'py/tests/utils',
        rule: 'tests.helper-folder',
        level: 'error',
        message: 'folder utils/ is no tier folder; support/ is the only helper folder name (spec 2.4 rule 5)',
      },
      {
        file: 'ts/tests/helpers',
        rule: 'tests.helper-folder',
        level: 'error',
        message: 'folder helpers/ is no tier folder; support/ is the only helper folder name (spec 2.4 rule 5)',
      },
      {
        file: 'ts/tests/unit/make-user.mts',
        rule: 'tests.helper',
        level: 'error',
        message: 'a tier folder holds test files only; move this helper to ts/tests/support/make-user.mts (spec 2.4 rule 5)',
      },
    ]);
  });

  it('fails a Python module with a C network client and no wrapper', async () => {
    const pyproject = '[project]\nname = "launchwright-mail"\ndependencies = ["psycopg2-binary>=2.9"]\n';
    const dir = await mail({ 'modules/mail/py/pyproject.toml': pyproject });
    expect(checkTestAnatomy(dir, 'module')).toEqual([
      {
        file: 'py/pyproject.toml',
        rule: 'tests.network-client',
        level: 'error',
        message:
          'psycopg2-binary is a C network client that the network guard cannot see; write a wrapper and list it in module.toml [testing] wrappers = { "psycopg2-binary" = "py/src/launchwright/mail/testing/network.py" } (spec 2.9.1)',
      },
    ]);
  });

  it('passes a C network client that the module wraps', async () => {
    const dir = await mail({
      'modules/mail/module.toml': 'name = "mail"\n\n[testing]\nwrappers = { "psycopg2-binary" = "py/src/launchwright/mail/testing/network.py" }\n',
      'modules/mail/py/pyproject.toml': '[project]\nname = "launchwright-mail"\ndependencies = ["psycopg2-binary>=2.9"]\n',
      'modules/mail/py/src/launchwright/mail/testing/network.py': '',
    });
    expect(checkTestAnatomy(dir, 'module')).toEqual([]);
  });

  it('fails a test file beside the source in a project', async () => {
    const root = await tmpDir();
    await writeTree(root, {
      'launchwright.config.ts': 'export default {};\n',
      'apps/api/src/domain/orders/total.mts': '',
      'apps/api/src/domain/orders/total.test.mts': '',
      'apps/api/tests/integration/domain/orders/save.test.mts': '',
      'apps/client/tests/e2e/checkout.e2e.mts': '',
      'apps/client/tests/unit/pages/home.dom.test.tsx': '',
      'apps/ai/src/demo_ai/services/rank.py': '',
      'apps/ai/tests/conftest.py': '',
      'apps/ai/tests/unit/services/test_rank.py': '',
      'packages/db/tests/integration/migrations.test.mts': '',
    });
    expect(checkTestAnatomy(root, 'project')).toEqual([
      {
        file: 'apps/api/src/domain/orders/total.test.mts',
        rule: 'tests.beside-source',
        level: 'error',
        message: 'tests sit in tests/, never beside the source; move it to apps/api/tests/unit/domain/orders/total.test.mts (spec 2.5)',
      },
    ]);
  });
});

describe('checkTestAnatomy in a project', () => {
  it('names the expected path of a test file outside every tests folder', async () => {
    const root = await tmpDir();
    await writeTree(root, {
      'launchwright.config.ts': 'export default {};\n',
      'apps/api/src/domain/orders/total.mts': '',
      'apps/api/src/routes.mts': '',
      'tests/total.test.mts': '',
      'tests/unknown.test.mts': '',
      'apps/api/routes.test.mts': '',
      'apps/api/test/routes.test.mts': '',
      'fixtures/golden/sample.test.mts': '',
    });
    expect(checkTestAnatomy(root, 'project').map((f) => [f.file, f.message])).toEqual([
      ['apps/api/routes.test.mts', 'this test file is outside a tests/<tier>/ folder; move it to apps/api/tests/unit/routes.test.mts (spec 2.4, 2.5)'],
      ['apps/api/test/routes.test.mts', 'this test file is outside a tests/<tier>/ folder; move it to apps/api/tests/unit/routes.test.mts (spec 2.4, 2.5)'],
      ['tests/total.test.mts', 'this test file is outside a tests/<tier>/ folder; move it to apps/api/tests/unit/domain/orders/total.test.mts (spec 2.4, 2.5)'],
      ['tests/unknown.test.mts', 'this test file is outside a tests/<tier>/ folder; move it to the tests/<tier>/ folder of the app it tests (spec 2.5)'],
    ]);
  });

  it('passes the tier folders and support/ of tests/ at the project root', async () => {
    const root = await tmpDir();
    await writeTree(root, {
      'launchwright.config.ts': 'export default {};\n',
      'apps/api/src/routes.mts': '',
      'tests/tsconfig.json': '{}\n',
      'tests/integration/boot.test.mts': '',
      'tests/integration/console-pages.dom.test.tsx': '',
      'tests/guards/unused-module.test.mts': '',
      'tests/integration/py/test_ai_app.py': '',
      'tests/support/lw.mts': '',
    });
    expect(checkTestAnatomy(root, 'project')).toEqual([]);
  });

  it('names the fix for a helper and a test file outside the tier folders of tests/ at the project root', async () => {
    const root = await tmpDir();
    await writeTree(root, {
      'launchwright.config.ts': 'export default {};\n',
      'tests/helpers.mts': '',
      'tests/slow/new-projects.test.mts': '',
      'tests/integration/data.json': '',
    });
    expect(checkTestAnatomy(root, 'project').map((f) => [f.file, f.rule, f.message])).toEqual([
      ['tests/helpers.mts', 'tests.helper', 'a tests/ folder holds tier folders and support/ only; move this helper to tests/support/helpers.mts (spec 2.4 rule 5)'],
      ['tests/integration/data.json', 'tests.data', 'a tier folder holds test files only; move this data file to fixtures/ beside ts/ and py/ (spec 2.4 rule 6)'],
      ['tests/slow/new-projects.test.mts', 'tests.misplaced', 'this test file is outside a tests/<tier>/ folder; move it to the tests/<tier>/ folder of the app it tests (spec 2.5)'],
    ]);
  });

  it('skips a venv folder outside a git checkout', async () => {
    const root = await tmpDir();
    await writeTree(root, {
      'launchwright.config.ts': 'export default {};\n',
      'apps/ai/venv/lib/python3.12/site-packages/six/test_six.py': '',
      'venv/lib/python3.12/site-packages/attr/test_attr.py': '',
    });
    expect(checkTestAnatomy(root, 'project')).toEqual([]);
  });

  it('skips the folders and files of the ignore list in the project scope', async () => {
    const root = await tmpDir();
    await writeTree(root, {
      'launchwright.config.ts': 'export default {};\n',
      'apps/webmail/src/inbox.mts': '',
      'apps/webmail/src/inbox.test.ts': '',
      'apps/webmail/tests/helpers.mts': '',
      'apps/webmail-old/src/inbox.mts': '',
      'apps/webmail-old/src/inbox.test.ts': '',
      'tools/one.test.mts': '',
    });
    const ignore = ['./apps/webmail/', 'tools/one.test.mts'];
    expect(checkTestAnatomy(root, 'project', { ignore }).map((f) => [f.file, f.rule])).toEqual([['apps/webmail-old/src/inbox.test.ts', 'tests.beside-source']]);
    expect(checkTestAnatomy(root, 'project').map((f) => f.file)).toEqual([
      'apps/webmail-old/src/inbox.test.ts',
      'apps/webmail/src/inbox.test.ts',
      'apps/webmail/tests/helpers.mts',
      'tools/one.test.mts',
    ]);
  });

  it('gives a test to the nearest workspace package that holds it', async () => {
    const root = await tmpDir();
    await writeTree(root, {
      'launchwright.config.ts': 'export default {};\n',
      'package.json': JSON.stringify({ workspaces: ['apps/*', 'apps/admin/ui'] }),
      'apps/admin/package.json': '{ "name": "@shop/admin" }\n',
      'apps/admin/ui/package.json': '{ "name": "@shop/admin-ui" }\n',
      'apps/admin/ui/src/pages/home.tsx': '',
      'apps/admin/ui/tests/unit/pages/home.dom.test.tsx': '',
      'apps/admin/ui/home.test.tsx': '',
    });
    expect(checkTestAnatomy(root, 'project').map((f) => [f.file, f.message])).toEqual([
      ['apps/admin/ui/home.test.tsx', 'this test file is outside a tests/<tier>/ folder; move it to apps/admin/ui/tests/unit/pages/home.dom.test.tsx (spec 2.4, 2.5)'],
    ]);
  });

  it('passes the tests of a nested package that pnpm-workspace.yaml lists', async () => {
    const root = await tmpDir();
    await writeTree(root, {
      'launchwright.config.ts': 'export default {};\n',
      'pnpm-workspace.yaml': 'packages:\n  - tools/*/cli\n',
      'tools/seed/cli/package.json': '{ "name": "@shop/seed" }\n',
      'tools/seed/cli/tests/unit/seed.test.mts': '',
    });
    expect(checkTestAnatomy(root, 'project')).toEqual([]);
  });

  it('passes the tests of a uv workspace member', async () => {
    const root = await tmpDir();
    await writeTree(root, {
      'launchwright.config.ts': 'export default {};\n',
      'pyproject.toml': '[tool.uv.workspace]\nmembers = ["services/*"]\n',
      'services/ranker/pyproject.toml': '[project]\nname = "ranker"\n',
      'services/ranker/src/ranker/rank.py': '',
      'services/ranker/tests/conftest.py': '',
      'services/ranker/tests/unit/test_rank.py': '',
      'services/ranker/test_rank.py': '',
    });
    expect(checkTestAnatomy(root, 'project').map((f) => [f.file, f.message])).toEqual([
      ['services/ranker/test_rank.py', 'this test file is outside a tests/<tier>/ folder; move it to services/ranker/tests/unit/test_rank.py (spec 2.4, 2.5)'],
    ]);
  });

  it('advises the e2e path for a Playwright spec file', async () => {
    const root = await tmpDir();
    const playwright = "import { expect, test } from '@playwright/test';\n";
    await writeTree(root, {
      'launchwright.config.ts': 'export default {};\n',
      'apps/client/src/total.mts': '',
      'apps/client/tests/checkout.spec.ts': playwright,
      'apps/client/tests/unit/login.spec.mts': playwright,
      'apps/client/src/signup.spec.ts': playwright,
      'apps/client/tests/total.spec.ts': "import { expect, it } from 'vitest';\n",
    });
    expect(checkTestAnatomy(root, 'project').map((f) => [f.file, f.rule, f.message])).toEqual([
      ['apps/client/src/signup.spec.ts', 'tests.beside-source', 'tests sit in tests/, never beside the source; move it to apps/client/tests/e2e/signup.e2e.mts (spec 2.5)'],
      ['apps/client/tests/checkout.spec.ts', 'tests.misplaced', 'this test file is outside a tier folder; move it to apps/client/tests/e2e/checkout.e2e.mts (spec 2.4, 2.6)'],
      ['apps/client/tests/total.spec.ts', 'tests.misplaced', 'this test file is outside a tier folder; move it to apps/client/tests/unit/total.test.mts (spec 2.4, 2.6)'],
      ['apps/client/tests/unit/login.spec.mts', 'tests.suffix', 'a Playwright test is a user flow named <flow>.e2e.mts in tests/e2e/; move it to apps/client/tests/e2e/login.e2e.mts (spec 2.6)'],
    ]);
  });
});

/** The suite shape of modules/llm/ts/src/testing/contract.mts: case names from a `.map` over a constant list. */
const LLM_SUITE = [
  "import { defineContract } from '@launchwrighthq/kernel/testing';",
  "export const STATUS_CASES: Array<[number, string]> = [[401, 'auth'], [429, 'rate']];",
  "export const chatContract = defineContract<ChatDriver>('llm.chat', CHAT_SPEC_VERSION, [",
  '  {',
  "    name: 'a text answer has text, usage and the model',",
  '    async run(d) {},',
  '  },',
  '  ...STATUS_CASES.map(([status, kind]) => ({',
  '    name: `HTTP ${status} throws LlmError of kind ${kind}`,',
  '    async run(d: ChatDriver) {},',
  '  })),',
  "  { name: 'a stray case that the file lacks', run() {} },",
  "], { casesFile: new URL('../../../fixtures/contract/chat.cases.json', import.meta.url) });",
  '',
].join('\n');

/**
 * The shape of modules/observe/py/src/launchwright/observe/testing/contracts.py: two suites in one
 * file, each in a function, with a `for` loop in a case function of the second suite. The first
 * suite uses the keyword form of ContractCase.
 */
const OBSERVE_SUITES = [
  'def logs_contract() -> ContractSuite[LogDriver]:',
  '    async def delivers(d: LogDriver) -> None:',
  '        await d.flush()',
  '',
  '    return define_contract(',
  '        "observe.logs",',
  '        LOGS_SPEC_VERSION,',
  '        [',
  '            ContractCase(name="write and flush deliver the record", run=delivers),',
  '            ContractCase[LogDriver](name="flush with nothing sends nothing", run=delivers),',
  '        ],',
  '    )',
  '',
  '',
  'def metrics_contract() -> ContractSuite[MetricsDriver]:',
  '    async def histogram(d: MetricsDriver) -> None:',
  '        for v in (12, 30, 3):',
  '            d.histogram("latency.ms", v, {"route": "/a"})',
  '        values = [*SEEDS, 4]',
  '',
  '    return define_contract(',
  '        "observe.metrics",',
  '        METRICS_SPEC_VERSION,',
  '        [',
  '            ContractCase("a histogram sends count, sum, min and max", histogram),',
  '        ],',
  '    )',
  '',
].join('\n');

describe('compareContractNames', () => {
  it('reads only the cases list of each suite, also the keyword form of a case', async () => {
    const root = await tmpDir();
    const file = (kind: string, names: string[]): string => JSON.stringify({ kind, specVersion: '1', cases: names.map((name) => ({ name })) });
    await writeTree(root, {
      'modules/observe/module.toml': 'name = "observe"\n',
      'modules/observe/py/src/launchwright/observe/testing/contracts.py': OBSERVE_SUITES,
      'modules/observe/fixtures/contract/logs.cases.json': file('observe.logs', ['write and flush deliver the record', 'flush with nothing sends nothing', 'keeps the order of the records']),
      'modules/observe/fixtures/contract/metrics.cases.json': file('observe.metrics', ['a histogram sends count, sum, min and max', 'a gauge sends the last value']),
    });
    expect(compareContractNames(join(root, 'modules', 'observe')).map((f) => [f.rule, f.message.match(/suite (\S+)/)?.[1], f.message.match(/"([^"]+)"/)?.[1]])).toEqual([
      ['contract.missing', 'observe.logs', 'keeps the order of the records'],
      ['contract.missing', 'observe.metrics', 'a gauge sends the last value'],
    ]);
  });

  it('reads the names of a helper of the same file that a suite spreads or passes', async () => {
    const root = await tmpDir();
    const helper = [
      "import { defineContract } from '@launchwrighthq/kernel/testing';",
      'function stateCases<S, D extends EdgeDriver<S>>(capability: Capability, sample: S): ContractCase<D>[] {',
      "  return [{ name: 'names its capability', run(d) {} }, { name: 'applies the state', async run(d) {} }];",
      '}',
      "export const cdnContract = defineContract<CdnDriver>('edge.cdn', '1', [",
      "  ...stateCases<typeof SAMPLES.cdn, CdnDriver>('cdn', SAMPLES.cdn),",
      "  { name: 'gives a public URL', run(d) {} },",
      "], { casesFile: casesFile('cdn') });",
      "export const dnsContract = defineContract<DnsDriver>('edge.dns', '1', stateCases<typeof SAMPLES.dns, DnsDriver>('dns', SAMPLES.dns), { casesFile: casesFile('dns') });",
      '',
    ].join('\n');
    const file = (kind: string, names: string[]): string => JSON.stringify({ kind, specVersion: '1', cases: names.map((name) => ({ name })) });
    await writeTree(root, {
      'modules/edge/module.toml': 'name = "edge"\n',
      'modules/edge/ts/src/testing/contract.mts': helper,
      'modules/edge/fixtures/contract/cdn.cases.json': file('edge.cdn', ['names its capability', 'applies the state', 'gives a public URL']),
      'modules/edge/fixtures/contract/dns.cases.json': file('edge.dns', ['names its capability', 'applies the state', 'removes a stale record']),
    });
    expect(compareContractNames(join(root, 'modules', 'edge')).map((f) => [f.rule, f.message])).toEqual([
      ['contract.missing', 'the TS suite edge.dns misses the case "removes a stale record" of fixtures/contract/dns.cases.json (spec 2.12)'],
    ]);
  });

  it('fails a suite with computed case names, and never reports them as missing', async () => {
    const root = await tmpDir();
    await writeTree(root, {
      'modules/llm/module.toml': 'name = "llm"\n',
      'modules/llm/ts/src/testing/contract.mts': LLM_SUITE,
      'modules/llm/py/src/launchwright/llm/testing/contract.py': [
        'CHAT_CONTRACT = define_contract(',
        '    "llm.chat",',
        '    "1",',
        '    [*[ContractCase[Driver](f"HTTP {s} fails", _run) for s in (401, 429)]],',
        ')',
        '',
      ].join('\n'),
      'modules/llm/fixtures/contract/chat.cases.json': JSON.stringify({
        kind: 'llm.chat',
        specVersion: '1',
        cases: [{ name: 'a text answer has text, usage and the model' }, { name: 'HTTP 401 throws LlmError of kind auth' }, { name: 'HTTP 429 throws LlmError of kind rate' }],
      }),
    });
    expect(compareContractNames(join(root, 'modules', 'llm')).map((f) => [f.file, f.rule, f.level])).toEqual([
      ['py/src/launchwright/llm/testing/contract.py', 'contract.computed', 'error'],
      ['ts/src/testing/contract.mts', 'contract.computed', 'error'],
      ['ts/src/testing/contract.mts', 'contract.extra', 'error'],
    ]);
  });

  it('fails when the Python suite misses a case name', async () => {
    const cases = { ...CASES, cases: [...CASES.cases, { name: 'reports a hard bounce' }] };
    const suite = TS_SUITE.replace("run() {} },", "run() {} },\n  { name: 'reports a hard bounce', run() {} },");
    const dir = await mail({
      'modules/mail/fixtures/contract/transport.cases.json': JSON.stringify(cases),
      'modules/mail/ts/src/testing/contract.mts': suite,
    });
    const expected = [
      {
        file: 'py/src/launchwright/mail/testing/contract.py',
        rule: 'contract.missing',
        level: 'error',
        message: 'the Python suite mail.transport misses the case "reports a hard bounce" of fixtures/contract/transport.cases.json (spec 2.12)',
      },
    ];
    expect(compareContractNames(dir)).toEqual(expected);
    expect(checkTestAnatomy(dir, 'module')).toEqual(expected);
  });

  it('fails an extra case name and a suite without a cases file', async () => {
    const dir = await mail({
      'modules/mail/py/src/launchwright/mail/testing/contract.py': PY_SUITE(['sends a plain text message', 'sends to two people']),
      'modules/mail/ts/src/testing/inbox.mts': "export const inboxContract = defineContract<Inbox>('mail.inbox', '1', [{ name: 'lists messages', run() {} }]);\n",
    });
    expect(compareContractNames(dir)).toEqual([
      {
        file: 'py/src/launchwright/mail/testing/contract.py',
        rule: 'contract.extra',
        level: 'error',
        message: 'the Python suite mail.transport has the case "sends to two people", which fixtures/contract/transport.cases.json does not list (spec 2.12)',
      },
      {
        file: 'ts/src/testing/inbox.mts',
        rule: 'contract.cases-file',
        level: 'error',
        message: 'the TS suite mail.inbox has no cases file; run lw make:contract mail.inbox or write fixtures/contract/inbox.cases.json (spec 2.12)',
      },
    ]);
  });
});
