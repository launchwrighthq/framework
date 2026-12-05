// The preset values that the rule file and the lw-testing skill show. Config section
// `testing` holds them as fixed keys, so `{{lw:testing.<key>}}` renders them and the text cannot
// drift from the presets, the templates and the lint rules.
import { fill, type LanguageTemplate, TEMPLATES } from './templates/index.mts';
import { TIERS, type Tier } from './tiers.mts';
import { TIMEOUTS } from './timeouts.mts';
import { WORKER_FORMULA } from './workers.mts';

/** Where each tier runs in a gate. */
const TIER_GATE: Record<Tier, string> = {
  unit: 'yes',
  contract: 'yes',
  integration: 'yes',
  guards: 'yes, always; impact never leaves it out',
  e2e: 'in the project gate; the framework runs it in the playground',
  live: 'never; `lw test --live <provider>`',
};

/** The names table: item, rule, example. */
export const NAME_RULES: ReadonlyArray<readonly [string, string, string]> = [
  ['TS test file', 'the mirror of the source path under the tier folder, `.test.mts`', '`src/services/ports.mts` gives `tests/unit/services/ports.test.mts`'],
  ['TS DOM test file', 'the same, `.dom.test.tsx`', '`tests/unit/pages/home.dom.test.tsx`'],
  ['Python test file', 'the mirror of the package path, `test_<module>.py`', '`launchwright/gpu/services/placement.py` gives `tests/unit/services/test_placement.py`'],
  ['Contract test file', 'the driver kind, every driver of the kind in one file', '`tests/contract/transport.test.mts`, `tests/contract/test_transport.py`'],
  ['e2e file', 'the user flow', '`tests/e2e/checkout.e2e.mts`'],
  ['`describe`', 'the subject: the exported name or the endpoint', "`describe('PortRegistry')`, `describe('POST /v1/orders')`"],
  ['`it`', 'one behaviour as a sentence in the present tense that starts with a verb, 4 words or more', "`it('refuses a port that another checkout holds')`"],
  ['Python test', '`test_<verb>_<behaviour>`', '`test_refuses_a_port_that_another_checkout_holds`'],
  ['Helper file', 'the subject of the helper, in `support/`', '`support/git-repo.mts`, `support/smtp_server.py`'],
  ['Fixture file', '`<subject>/<case>.<ext>` in `fixtures/`, kebab case', '`fixtures/http/stripe/refund-partial.json`'],
  ['Factory', '`make<Entity>(overrides)` gives a plain object; `insert<Entity>(db, overrides)` writes a row', '`makeOrder({ total: 500 })`, `insert_order(db, total=500)`'],
];

/** The rules for test content and the tool that enforces each one. "Review" means no tool can check it. */
export const CONTENT_RULES: ReadonlyArray<readonly [string, string]> = [
  ['A test checks one behaviour. Its `it` title states the behaviour as a sentence.', 'lint `lw-test/title`: 4 words or more, no "should", no "works"'],
  ['A test docstring or the leading comment of an `it` body says what the name cannot: a reason, a unit or a source. It never repeats the name.', 'lint `lw-test/no-restated-name`'],
  ['Write the failing test first. Prove a guard test red once: put the defect back.', 'review; the commit body states the red run'],
  ['An assertion is exact. An expected value comes from config, a fixture or the factory input, never from a copied number.', 'review'],
  ['Never weaken an assertion, raise a limit or delete a test to make a run pass.', 'review; `lw test` flags a changed `expect` line in a commit that changes no source line'],
  ['Replace a dependency through the container (`app.instance`, `app.singleton`) or an option. No `vi.mock` of Launchwright code.', 'lint `lw-test/no-vi-mock`: an error in modules, a warning in projects'],
  ['Use the fake driver of the module. Extend the fake when it lacks a behaviour; do not patch it in one test.', 'review'],
  ['No test asserts that a removed name stays absent.', 'review'],
  ['No test reads source text, except in `guards/`.', 'runtime: an `fs` read of a `src/` path fails outside `guards/`'],
  ['No test of a test helper or of dead code. Delete the tests of a tool with the tool.', 'review'],
  ['A table of cases has 12 rows at most in `it.each` or `parametrize`. A larger table uses `sweep(cases, fn)`.', 'lint `lw-test/max-each-rows`'],
  ['No real sleep, no bare fake timers, no direct time in source. Use `fakeClock()` and `clock.advance(ms)`.', 'lint `lw-test/no-real-sleep`, `lw-test/no-bare-fake-timers`, `lw/no-direct-time`'],
  ['No fixed port. A server listens on port 0; an app gets a registry port.', 'lint `lw-test/no-fixed-port`'],
  ['No `Math.random` and no stub of the global `fetch`. Use `seededRandom()` and an injected `recordedFetch()`.', 'lint `lw-test/no-math-random`, `lw-test/no-global-fetch-stub`'],
  ['No temp folder outside `tmpDir()` or `tmp_path`.', 'runtime guard'],
  ['No test reads the host: load average, CPU count, cgroup, other checkouts.', 'runtime: `os.loadavg`, `os.cpus`, `/proc` and `/sys/fs/cgroup` throw in tests'],
  ['Clean up in `afterEach` or in fixture teardown, never at the end of the test body.', 'lint `lw-test/no-cleanup-in-body`'],
  ['A DOM test loads its lazy chunks in `beforeAll`.', 'review; the `waitFor` timeout message names it'],
  ['No `.only`, no skip, no retry, no timeout. An expected failure is a strict xfail with a `SPEC-ID: text` reason.', 'lint `vitest/no-focused-tests`, `lw-test/no-skip`, `lw-test/no-retry`, `lw-test/no-timeout`, `lw-test/xfail-reason`; ruff `PT` and `TID251`'],
  ['No `test(`: use `it(`. No `expect` outside `it`.', 'lint `vitest/consistent-test-it`, `vitest/no-standalone-expect`'],
  ['Fix a flake at its cause. Prove the fix with `lw test <file> --repeat 20 --stress`.', 'review; the commit body states the proof'],
];

/** The example source of the skeletons: `services/keys.mts` of the `cache` module, with the export `keyFor`. */
const EXAMPLE: Record<'ts' | 'py', Record<string, string>> = {
  ts: {
    mirror: 'services/keys',
    mirrorDir: 'services/',
    suffix: '.test.mts',
    stem: 'keys',
    subject: 'keyFor',
    snake: 'key_for',
    arrange: '',
    actual: '{ keyFor }',
    module: 'launchwright.cache.services.keys',
    source: '../../src/services/keys.mts',
    kind: 'transport',
    suite: 'transportContract',
    driver: 'FakeTransport',
    provider: 'stripe',
    providerSnake: 'stripe',
  },
  py: {
    mirrorDir: 'services/',
    stem: 'keys',
    subject: 'key_for',
    snake: 'key_for',
    module: 'launchwright.cache.services.keys',
    source: 'src/launchwright/cache/services/keys.py',
    kind: 'transport',
    suite: 'TRANSPORT_CONTRACT',
    driver: 'FakeTransport',
    provider: 'stripe',
    providerSnake: 'stripe',
  },
};

/** The values of config section `testing` that only the presets set. */
export interface RuleValues {
  /** The hang timeouts in seconds. */
  timeouts: typeof TIMEOUTS;
  workerFormula: string;
  /** Markdown tables: the tiers, the names, the content rules, the test path of each tier. */
  tiers: string;
  names: string;
  rules: string;
  placement: string;
  /** Markdown: the skeleton of each tier, from the templates of `lw make:test`. */
  skeletons: string;
}

function table(head: string[], rows: ReadonlyArray<ReadonlyArray<string>>): string {
  const line = (cells: ReadonlyArray<string>): string => `| ${cells.join(' | ')} |`;
  return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n');
}

/** A template path with each `{{name}}` shown as `<name>`. */
function pattern(t: LanguageTemplate | null): string {
  return t === null ? 'none' : `\`${t.path.replace(/\{\{(\w+)\}\}/g, '<$1>')}\``;
}

/** One test file of the template with the example values. */
function skeleton(t: LanguageTemplate, values: Record<string, string>): string {
  const parts = [t.header, t.imports.join('\n'), t.head, t.block].filter((p) => p !== '');
  return fill(parts.join('\n\n'), values);
}

function skeletons(): string {
  const out: string[] = [];
  for (const tier of TIERS) {
    const t = TEMPLATES[tier];
    out.push(`### ${tier}`, '', t.when, '');
    if (t.ts !== null) out.push(`\`${fill(t.ts.path, EXAMPLE.ts)}\`:`, '', '```ts', skeleton(t.ts, EXAMPLE.ts), '```', '');
    // A Python contract test is named after the driver kind: `test_transport`.
    const py = tier === 'contract' ? { ...EXAMPLE.py, snake: EXAMPLE.py.kind as string } : EXAMPLE.py;
    if (t.py !== null) out.push(`\`${fill(t.py.path, py)}\`:`, '', '```python', skeleton(t.py, py), '```', '');
  }
  return out.join('\n').trimEnd();
}

/** The preset values of the rule file and the skill. */
export function ruleValues(): RuleValues {
  return {
    timeouts: TIMEOUTS,
    workerFormula: WORKER_FORMULA,
    tiers: table(
      ['Tier', 'Folder', 'What it holds and may use', 'Runs in the gate'],
      TIERS.map((tier) => [`\`${tier}\``, `\`tests/${tier}/\``, TEMPLATES[tier].when, TIER_GATE[tier]]),
    ),
    names: table(['Item', 'Rule', 'Example'], NAME_RULES),
    rules: table(['Rule', 'Enforcement'], CONTENT_RULES),
    placement: table(
      ['Tier', 'TS test file', 'Python test file'],
      TIERS.map((tier) => [`\`${tier}\``, pattern(TEMPLATES[tier].ts), pattern(TEMPLATES[tier].py)]),
    ),
    skeletons: skeletons(),
  };
}
