import { describe, expect, it } from 'vitest';
import { MigrateStep } from '../../../../src/drivers/step/migrate.mts';
import { FakeMigrations } from '../../../../src/testing/fake-process.mts';
import { stepContext } from '../../../../src/testing/step-contract.mts';

const URL = 'postgres://app:pw-0001@db.example.test:5432/app';
const FILES = ['0000_init.sql', '0001_orders.sql'];

describe('MigrateStep', () => {
  it('names DATABASE_URL as its key, and no key when an infra output holds the URL', () => {
    expect(new MigrateStep().requires()).toEqual(['DATABASE_URL']);
    expect(new MigrateStep({ database: 'infra.data.database_url' }).requires()).toEqual([]);
  });

  it('plans the pending migrations with lw db pending in the project root', async () => {
    const db = new FakeMigrations(FILES, ['0000_init.sql']);
    const ctx = stepContext({ env: { DATABASE_URL: URL } });
    const plan = await new MigrateStep({}, { run: db.run }).plan(ctx);
    expect(plan).toEqual({ state: 'planned', summary: '1 pending: 0001_orders.sql', record: { pending: ['0001_orders.sql'] } });
    expect(db.calls).toEqual([{ command: 'npx', args: ['--no-install', 'lw', 'db', 'pending'], cwd: ctx.root, env: ctx.env }]);
    expect(ctx.lines).toEqual(['0001_orders.sql']);
    expect(ctx.milestones).toEqual(['checking pending migrations', '1 pending: 0001_orders.sql']);
  });

  it('applies the pending migrations with lw db migrate, then plans unchanged', async () => {
    const db = new FakeMigrations(FILES);
    const step = new MigrateStep({}, { run: db.run });
    const ctx = stepContext({ env: { DATABASE_URL: URL } });
    expect(await step.apply(await step.plan(ctx), ctx)).toEqual({ state: 'changed', summary: '2 applied' });
    expect(db.applied).toEqual(FILES);
    expect(await step.plan(ctx)).toEqual({ state: 'unchanged', summary: 'no pending migrations' });
  });

  it('turns the lines of lw db migrate around each migration into milestones', async () => {
    const db = new FakeMigrations(FILES);
    const step = new MigrateStep({}, { run: db.run });
    const ctx = stepContext({ env: { DATABASE_URL: URL } });
    await step.apply(await step.plan(ctx), ctx);
    expect(ctx.milestones).toEqual([
      'checking pending migrations',
      '2 pending: 0000_init.sql, 0001_orders.sql',
      'applying 0000_init.sql',
      'applied 0000_init.sql in 0.1s',
      'applying 0001_orders.sql',
      'applied 0001_orders.sql in 0.1s',
    ]);
    expect(ctx.lines).toEqual(FILES);
  });

  it('reports no pending migrations as a milestone of the plan', async () => {
    const ctx = stepContext({ env: { DATABASE_URL: URL } });
    await new MigrateStep({}, { run: new FakeMigrations(FILES, FILES).run }).plan(ctx);
    expect(ctx.milestones).toEqual(['checking pending migrations', 'no pending migrations']);
  });

  it('has the title Database migration', () => {
    expect(new MigrateStep().title).toBe('Database migration');
  });

  it('refuses a database that holds a migration that the commit lacks', async () => {
    const db = new FakeMigrations(['0000_init.sql'], ['0000_init.sql', '0001_orders.sql']);
    const ctx = stepContext({ env: { DATABASE_URL: URL } });
    await expect(new MigrateStep({}, { run: db.run }).plan(ctx)).rejects.toMatchObject({
      code: 'deploy.step.migrate.unknown',
      message: `the database holds a migration that commit ${ctx.commit.slice(0, 12)} lacks: db.migrations.unknown: the database holds 0001_orders.sql, which packages/db/migrations lacks. Check out a commit that holds them.`,
    });
    expect(db.lines()).toEqual(['npx --no-install lw db pending']);
  });

  it('gives lw db the database URL of an infra output', async () => {
    const db = new FakeMigrations(FILES, FILES);
    const ctx = stepContext({ env: {}, earlier: [{ name: 'infra', kind: 'infra', state: 'changed', outputs: { 'infra.data.database_url': URL } }] });
    await new MigrateStep({ database: 'infra.data.database_url' }, { run: db.run }).plan(ctx);
    expect(db.urls).toEqual([URL]);
  });

  it('fails with deploy.step.migrate.database when the infra output is missing', async () => {
    const step = new MigrateStep({ database: 'infra.data.database_url' }, { run: new FakeMigrations(FILES).run });
    await expect(step.plan(stepContext({ env: {} }))).rejects.toMatchObject({ code: 'deploy.step.migrate.database' });
  });

  it('runs lw through the configured command', async () => {
    const db = new FakeMigrations(FILES, FILES);
    await new MigrateStep({ lw: ['pnpm', 'exec', 'lw'] }, { run: db.run }).plan(stepContext({ env: { DATABASE_URL: URL } }));
    expect(db.lines()).toEqual(['pnpm exec lw db pending']);
  });
});
