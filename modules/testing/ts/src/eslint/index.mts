import type { ESLint, Linter, Rule } from 'eslint';
import maxEachRows from './services/max-each-rows.mts';
import noBareFakeTimers from './services/no-bare-fake-timers.mts';
import noBooleanSwitch from './services/no-boolean-switch.mts';
import noCleanupInBody from './services/no-cleanup-in-body.mts';
import noDirectTime from './services/no-direct-time.mts';
import { noDisabledTests } from './services/no-disabled-tests.mts';
import noFixedPort from './services/no-fixed-port.mts';
import noGlobalFetchStub from './services/no-global-fetch-stub.mts';
import noMathRandom from './services/no-math-random.mts';
import noRealSleep from './services/no-real-sleep.mts';
import noRestatedName from './services/no-restated-name.mts';
import noRetry from './services/no-retry.mts';
import noSkip from './services/no-skip.mts';
import noTimeout from './services/no-timeout.mts';
import noViMock from './services/no-vi-mock.mts';
import title from './services/title.mts';
import xfailReason from './services/xfail-reason.mts';
import { importLintPackage } from './services/lint-packages.mts';

const vitest = await importLintPackage('@launchwrighthq/testing/eslint', async () => (await import('@vitest/eslint-plugin')).default);

/** The lw-test lint rules and the direct-time rule. */
export const lwTestPlugin: ESLint.Plugin = {
  meta: { name: 'lw-test' },
  rules: {
    title,
    'no-restated-name': noRestatedName,
    'no-real-sleep': noRealSleep,
    'no-timeout': noTimeout,
    'no-vi-mock': noViMock,
    'max-each-rows': maxEachRows,
    'no-fixed-port': noFixedPort,
    'no-cleanup-in-body': noCleanupInBody,
    'no-bare-fake-timers': noBareFakeTimers,
    'no-global-fetch-stub': noGlobalFetchStub,
    'no-math-random': noMathRandom,
    'no-skip': noSkip,
    'no-disabled-tests': noDisabledTests(vitest.rules?.['no-disabled-tests'] as Rule.RuleModule),
    'no-retry': noRetry,
    'xfail-reason': xfailReason,
  },
};

export const lwPlugin: ESLint.Plugin = {
  meta: { name: 'lw' },
  rules: { 'no-direct-time': noDirectTime, 'no-boolean-switch': noBooleanSwitch },
};

const TIERS = '{unit,contract,integration,guards,e2e,live}';
const TEST_FILES = [`**/tests/${TIERS}/**/*.{mts,ts,tsx}`];
/** The helpers of the tests. They get the lw-test rules, not the Vitest rules of a test file. */
const SUPPORT_FILES = ['**/tests/support/**/*.{mts,ts,tsx}'];
const SOURCE_FILES = ['modules/*/ts/src/**/*.{mts,ts,tsx}', 'apps/*/src/**/*.{mts,ts,tsx}'];

const config: Linter.Config[] = [
  {
    name: 'lw-test/tests',
    files: [...TEST_FILES, ...SUPPORT_FILES],
    plugins: { 'lw-test': lwTestPlugin },
    rules: {
      'lw-test/title': 'error',
      'lw-test/no-restated-name': 'error',
      'lw-test/no-real-sleep': 'error',
      'lw-test/no-timeout': 'error',
      'lw-test/no-vi-mock': 'warn',
      'lw-test/max-each-rows': ['error', { max: 12 }],
      'lw-test/no-fixed-port': 'error',
      'lw-test/no-cleanup-in-body': 'error',
      'lw-test/no-bare-fake-timers': 'error',
      'lw-test/no-global-fetch-stub': 'error',
      'lw-test/no-math-random': 'error',
      'lw-test/no-skip': 'error',
      'lw-test/no-retry': 'error',
      'lw-test/xfail-reason': 'error',
    },
  },
  {
    // A live test waits for a real provider: a delivery event, a sandbox buyer. A fake clock
    // cannot move that, so the test polls on the real clock and sets its own timeout.
    name: 'lw-test/live',
    files: ['**/tests/live/**/*.{mts,ts,tsx}'],
    plugins: { 'lw-test': lwTestPlugin },
    rules: { 'lw-test/no-real-sleep': 'off', 'lw-test/no-timeout': 'off' },
  },
  {
    name: 'lw-test/no-vi-mock-in-modules',
    files: [`modules/**/tests/${TIERS}/**/*.{mts,ts,tsx}`],
    plugins: { 'lw-test': lwTestPlugin },
    rules: { 'lw-test/no-vi-mock': 'error' },
  },
  {
    name: 'lw-test/vitest',
    files: TEST_FILES,
    ignores: [`**/tests/e2e/**`],
    plugins: { vitest: vitest as unknown as ESLint.Plugin, 'lw-test': lwTestPlugin },
    rules: {
      ...(vitest.configs.recommended.rules as Linter.RulesRecord),
      'vitest/no-focused-tests': 'error',
      'vitest/no-disabled-tests': 'off',
      'lw-test/no-disabled-tests': 'error',
      'vitest/consistent-test-it': ['error', { fn: 'it', withinDescribe: 'it' }],
      'vitest/no-standalone-expect': 'error',
      'vitest/valid-expect': ['error', { maxArgs: 2 }],
      'vitest/expect-expect': ['error', { assertFunctionNames: ['expect', 'expectGolden', 'sweep', 'runContract'] }],
    },
  },
  {
    name: 'lw/no-direct-time',
    files: SOURCE_FILES,
    plugins: { lw: lwPlugin },
    rules: { 'lw/no-direct-time': 'error' },
  },
];

export default config;
