import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { excludeFolders, outsideFolders, planTests, type RepoView, type Selection, type TestFile } from '../../../src/services/plan.mts';

const FILES: TestFile[] = [
  { path: 'modules/kernel/ts/tests/unit/app.test.mts', tier: 'unit', runner: 'vitest' },
  { path: 'modules/cache/ts/tests/unit/services/keys.test.mts', tier: 'unit', runner: 'vitest' },
  { path: 'modules/cache/ts/tests/guards/anatomy.test.mts', tier: 'guards', runner: 'vitest' },
  { path: 'modules/queue/ts/tests/unit/services/lease.test.mts', tier: 'unit', runner: 'vitest' },
  { path: 'modules/queue/py/tests/integration/services/test_worker.py', tier: 'integration', runner: 'pytest' },
  { path: 'modules/ui/ts/tests/unit/button.dom.test.tsx', tier: 'unit', runner: 'vitest' },
  { path: 'modules/ui/ts/tests/guards/names.test.mts', tier: 'guards', runner: 'vitest' },
  { path: 'modules/jobs/ts/tests/contract/jobs.test.mts', tier: 'contract', runner: 'vitest' },
  { path: 'modules/stripe/ts/tests/live/refund.test.mts', tier: 'live', runner: 'vitest', live: ['stripe'] },
  { path: 'modules/stripe/ts/tests/live/other.test.mts', tier: 'live', runner: 'vitest', live: ['paypal'] },
  { path: 'apps/api/tests/unit/routes.test.mts', tier: 'unit', runner: 'vitest' },
];

const REPO: RepoView = {
  packages: [
    { name: 'kernel', dir: 'modules/kernel', languages: ['ts', 'py'] },
    { name: 'testing', dir: 'modules/testing', languages: ['ts', 'py'] },
    { name: 'cache', dir: 'modules/cache', languages: ['ts'] },
    { name: 'queue', dir: 'modules/queue', languages: ['ts', 'py'] },
    { name: 'ui', dir: 'modules/ui', languages: ['ts'] },
    { name: 'jobs', dir: 'modules/jobs', languages: ['ts'] },
    { name: 'stripe', dir: 'modules/stripe', languages: ['ts'] },
    { name: '@acme/api', dir: 'apps/api', languages: ['ts'] },
  ],
  files: FILES,
};

function sel(over: Partial<Selection> = {}): Selection {
  return { paths: [], names: [], tiers: null, all: false, ci: false, live: [], ...over };
}

const GUARDS = ['modules/cache/ts/tests/guards/anatomy.test.mts', 'modules/ui/ts/tests/guards/names.test.mts'];

describe('planTests', () => {
  it('plans the mirror tests of a source file and a named test file', () => {
    const plan = planTests(
      sel({ paths: ['modules/cache/ts/src/services/keys.mts', 'modules/ui/ts/tests/unit/button.dom.test.tsx', 'modules/queue/py/src/launchwright/queue/services/worker.py'] }),
      REPO,
    );
    expect(plan.files).toEqual([
      'modules/cache/ts/tests/unit/services/keys.test.mts',
      'modules/ui/ts/tests/unit/button.dom.test.tsx',
      'modules/queue/py/tests/integration/services/test_worker.py',
    ]);
    expect(plan.full).toBe(false);
  });

  it('runs a named guard and adds no other guard to a selection of files or of a folder', () => {
    expect(planTests(sel({ paths: [GUARDS[0]!] }), REPO).files).toEqual([GUARDS[0]]);
    expect(planTests(sel({ paths: ['modules/ui/ts/tests/unit'] }), REPO).files).toEqual(['modules/ui/ts/tests/unit/button.dom.test.tsx']);
  });

  it('adds the guards of every package to a selection by package, also next to a named file', () => {
    expect(planTests(sel({ paths: ['modules/queue/ts', 'modules/ui/ts/tests/unit/button.dom.test.tsx'] }), REPO).files.slice(-2)).toEqual(GUARDS);
    expect(planTests(sel({ names: ['cache'], tiers: ['unit'] }), REPO).files).toEqual(['modules/cache/ts/tests/unit/services/keys.test.mts', ...GUARDS]);
  });

  it('plans every test of a named module or app', () => {
    const plan = planTests(sel({ names: ['cache', 'apps/api'] }), REPO);
    expect(plan.packages.map((p) => [p.name, p.why])).toEqual([
      ['cache', 'selected'],
      ['@acme/api', 'selected'],
    ]);
    expect(plan.files).toEqual(['modules/cache/ts/tests/unit/services/keys.test.mts', 'apps/api/tests/unit/routes.test.mts', ...GUARDS]);
  });

  it('plans the full suite with no selection, with CI=true and with --all, and leaves the live tier out', () => {
    expect(planTests(sel(), REPO)).toMatchObject({ full: true, reason: 'full: no selection' });
    expect(planTests(sel({ ci: true }), REPO)).toMatchObject({ full: true, reason: 'full: CI=true' });
    const all = planTests(sel({ all: true }), REPO);
    expect(all).toMatchObject({ full: true, reason: 'full: --all' });
    expect(all.files).toHaveLength(FILES.length - 2);
    expect(all.files).not.toContain('modules/stripe/ts/tests/live/refund.test.mts');
  });

  it('refuses a selection with no tests', () => {
    const run = (): unknown => planTests(sel({ names: ['ui'], tiers: ['integration'] }), REPO);
    expect(run).toThrow(LaunchwrightError);
    expect(run).toThrow('the selection ui --tier integration has no tests');
  });

  it('refuses a name that is no package', () => {
    expect(() => planTests(sel({ names: ['nosuch'] }), REPO)).toThrow('nosuch is no package, module, app or path');
  });

  it('plans only the live tests of the named provider', () => {
    const plan = planTests(sel({ live: ['stripe'] }), REPO);
    expect(plan.files).toEqual(['modules/stripe/ts/tests/live/refund.test.mts']);
    expect(plan.tiers).toEqual(['live']);
  });

  it('leaves the packages and test files of an excluded folder out of the plan', () => {
    const view = excludeFolders(REPO, ['apps/']);
    expect(view.packages.map((p) => p.dir)).not.toContain('apps/api');
    expect(planTests(sel({ all: true }), view).files).not.toContain('apps/api/tests/unit/routes.test.mts');
  });

  it('keeps a path outside each folder and file of the list, and a sibling with a longer name', () => {
    const kept = outsideFolders(['./apps/webmail/', 'packages/db/src/migrate.mts']);
    expect(['apps/webmail', 'apps/webmail/src/a.mts', 'packages/db/src/migrate.mts', 'apps/webmail-old/a.mts', 'packages/db/src/migrate.mts.bak'].map(kept)).toEqual([false, false, false, true, true]);
    expect(outsideFolders([])('apps/api/src/main.mts')).toBe(true);
  });
});
