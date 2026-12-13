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

function repo(changes: RepoView['changes']): RepoView {
  return {
    packages: [
      { name: 'kernel', dir: 'modules/kernel', languages: ['ts', 'py'], deps: [], reads: [] },
      { name: 'testing', dir: 'modules/testing', languages: ['ts', 'py'], deps: ['kernel'], reads: [] },
      { name: 'cache', dir: 'modules/cache', languages: ['ts'], deps: ['kernel'], reads: [] },
      { name: 'queue', dir: 'modules/queue', languages: ['ts', 'py'], deps: ['kernel', 'cache'], reads: [] },
      { name: 'ui', dir: 'modules/ui', languages: ['ts'], deps: ['kernel'], reads: [] },
      { name: 'jobs', dir: 'modules/jobs', languages: ['ts'], deps: ['kernel'], reads: ['contracts/jobs/**'] },
      { name: 'stripe', dir: 'modules/stripe', languages: ['ts'], deps: ['kernel'], reads: [] },
      { name: '@acme/api', dir: 'apps/api', languages: ['ts'], deps: ['queue'], reads: [] },
    ],
    files: FILES,
    changes,
  };
}

function sel(over: Partial<Selection> = {}): Selection {
  return { paths: [], names: [], tiers: null, all: false, ci: false, live: [], ...over };
}

const GUARDS = ['modules/cache/ts/tests/guards/anatomy.test.mts', 'modules/ui/ts/tests/guards/names.test.mts'];

describe('planTests', () => {
  it('plans the mirror tests of a source file and a named test file', () => {
    const plan = planTests(
      sel({ paths: ['modules/cache/ts/src/services/keys.mts', 'modules/ui/ts/tests/unit/button.dom.test.tsx', 'modules/queue/py/src/launchwright/queue/services/worker.py'] }),
      repo({ base: 'main', files: [] }),
    );
    expect(plan.files).toEqual([
      'modules/cache/ts/tests/unit/services/keys.test.mts',
      'modules/ui/ts/tests/unit/button.dom.test.tsx',
      'modules/queue/py/tests/integration/services/test_worker.py',
      ...GUARDS,
    ]);
    expect(plan.full).toBe(false);
  });

  it('plans every test of a named module or app', () => {
    const plan = planTests(sel({ names: ['cache', 'apps/api'] }), repo({ base: 'main', files: [] }));
    expect(plan.packages.map((p) => [p.name, p.why])).toEqual([
      ['cache', 'selected'],
      ['@acme/api', 'selected'],
    ]);
    expect(plan.files).toEqual(['modules/cache/ts/tests/unit/services/keys.test.mts', 'apps/api/tests/unit/routes.test.mts', ...GUARDS]);
  });

  it('plans cache and its dependents for a change in cache', () => {
    const plan = planTests(sel(), repo({ base: 'main', files: ['modules/cache/ts/src/services/keys.mts'] }));
    expect(plan.reason).toBe('1 changed file since main');
    expect(plan.packages.map((p) => [p.name, p.why])).toEqual([
      ['cache', 'changed'],
      ['queue', 'depends on cache'],
      ['@acme/api', 'depends on queue'],
    ]);
    expect(plan.files).toEqual([
      'modules/cache/ts/tests/unit/services/keys.test.mts',
      'modules/queue/ts/tests/unit/services/lease.test.mts',
      'modules/queue/py/tests/integration/services/test_worker.py',
      'apps/api/tests/unit/routes.test.mts',
      ...GUARDS,
    ]);
    expect(plan.tiers).toEqual(['unit', 'integration', 'guards']);
  });

  it('plans a package whose tests read a changed file', () => {
    const plan = planTests(sel(), repo({ base: 'main', files: ['contracts/jobs/send.json'] }));
    expect(plan.full).toBe(false);
    expect(plan.packages.map((p) => [p.name, p.why])).toEqual([['jobs', 'reads contracts/jobs/send.json']]);
  });

  it('plans everything for a lockfile change and prints the reason', () => {
    const plan = planTests(sel(), repo({ base: 'main', files: ['modules/cache/ts/src/a.mts', 'pnpm-lock.yaml'] }));
    expect(plan.full).toBe(true);
    expect(plan.reason).toBe('full: pnpm-lock.yaml changed');
    expect(plan.packages).toHaveLength(8);
    expect(plan.files).not.toContain('modules/stripe/ts/tests/live/refund.test.mts');
  });

  it('plans everything for a change in the kernel module or an unowned file', () => {
    expect(planTests(sel(), repo({ base: 'main', files: ['modules/kernel/ts/src/app.mts'] })).reason).toBe('full: modules/kernel/ts/src/app.mts changed');
    expect(planTests(sel(), repo({ base: 'main', files: ['docs/notes.md'] })).reason).toBe('full: docs/notes.md maps to no package');
  });

  it('always plans the guards tier', () => {
    const plan = planTests(sel({ tiers: ['unit'] }), repo({ base: 'main', files: ['modules/cache/ts/src/a.mts'] }));
    expect(plan.files).toEqual([
      'modules/cache/ts/tests/unit/services/keys.test.mts',
      'modules/queue/ts/tests/unit/services/lease.test.mts',
      'apps/api/tests/unit/routes.test.mts',
      ...GUARDS,
    ]);
  });

  it('plans the full suite with CI=true and with --all', () => {
    const changes = { base: 'main', files: ['modules/cache/ts/src/a.mts'] };
    expect(planTests(sel({ ci: true }), repo(changes))).toMatchObject({ full: true, reason: 'full: CI=true' });
    expect(planTests(sel({ all: true }), repo(changes))).toMatchObject({ full: true, reason: 'full: --all' });
  });

  it('plans the full suite and says why when git cannot list changes', () => {
    const plan = planTests(sel(), repo({ error: 'git merge-base HEAD main exited 128' }));
    expect(plan).toMatchObject({ full: true, reason: 'full: git cannot list the changes (git merge-base HEAD main exited 128)' });
  });

  it('plans nothing when no file changed', () => {
    const plan = planTests(sel(), repo({ base: 'main', files: [] }));
    expect(plan).toMatchObject({ reason: 'no file changed', full: false, files: [], packages: [] });
  });

  it('refuses a selection with no tests', () => {
    const run = (): unknown => planTests(sel({ names: ['ui'], tiers: ['integration'] }), repo({ base: 'main', files: [] }));
    expect(run).toThrow(LaunchwrightError);
    expect(run).toThrow('the selection ui --tier integration has no tests');
  });

  it('refuses a name that is no package', () => {
    expect(() => planTests(sel({ names: ['nosuch'] }), repo({ base: 'main', files: [] }))).toThrow('nosuch is no package, module, app or path');
  });

  it('plans only the live tests of the named provider', () => {
    const plan = planTests(sel({ live: ['stripe'] }), repo({ base: 'main', files: [] }));
    expect(plan.files).toEqual(['modules/stripe/ts/tests/live/refund.test.mts']);
    expect(plan.tiers).toEqual(['live']);
  });

  it('leaves the packages, test files and changes of an excluded folder out of the plan', () => {
    const view = excludeFolders(repo({ base: 'main', files: ['apps/api/src/main.mts', 'modules/cache/ts/src/a.mts'] }), ['apps/']);
    expect(view.packages.map((p) => p.dir)).not.toContain('apps/api');
    expect(planTests(sel({ all: true }), view).files).not.toContain('apps/api/tests/unit/routes.test.mts');
    const changed = planTests(sel(), view);
    expect(changed.reason).toBe('1 changed file since main');
    expect(changed.packages.map((p) => p.name)).toEqual(['cache', 'queue']);
  });

  it('keeps a path outside each folder and file of the list, and a sibling with a longer name', () => {
    const kept = outsideFolders(['./apps/webmail/', 'packages/db/src/migrate.mts']);
    expect(['apps/webmail', 'apps/webmail/src/a.mts', 'packages/db/src/migrate.mts', 'apps/webmail-old/a.mts', 'packages/db/src/migrate.mts.bak'].map(kept)).toEqual([false, false, false, true, true]);
    expect(outsideFolders([])('apps/api/src/main.mts')).toBe(true);
  });
});
