// The console endpoints of `modals` (`modalsConsole`): the "All modals" counts and the modals of one
// user, behind the leaf `modals.read`, in the tenant of the operator.
import { randomBytes } from 'node:crypto';
import { authProvider, authTables, USERS } from '@launchwrighthq/auth';
import { cacheProvider } from '@launchwrighthq/cache';
import { bootConsoleTest, type ConsoleTest, T1, T2 } from '@launchwrighthq/console/testing';
import { mailProvider } from '@launchwrighthq/mail';
import { ratelimitProvider } from '@launchwrighthq/ratelimit';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it } from 'vitest';
import { type ModalTotalsView, modalsConsole, type UserModalView } from '../../../src/console/index.mts';
import { MODAL_EVENTS, modalsProvider, modalsTables } from '../../../src/index.mts';
import { shownEvent } from '../../support/app.mts';

const READER = 'u-reader';
const PLAIN = 'u-plain';

let t: ConsoleTest;
afterEach(async () => {
  await t.close();
});

async function boot(): Promise<ConsoleTest> {
  t = await bootConsoleTest({
    providers: [secretsProvider, mailProvider, cacheProvider, authProvider, ratelimitProvider, modalsProvider],
    tables: [...authTables, ...modalsTables],
    extensions: [modalsConsole],
    config: {
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      mail: { default: 'fake', from: 'App <noreply@example.com>' },
      cache: { default: 'memory' },
      auth: { secret: 'a-test-secret-that-is-long-enough-1234', methods: { default: 'fake', drivers: { fake: {} } } },
      modals: { ids: ['welcome', 'offer'] },
    },
  });
  await t.grant(READER, ['modals.read']);
  await t.grant(PLAIN, ['console.enter']);
  return t;
}

/** A user of `tenantId` with one closed show of `modal`. */
async function userWithShow(tenantId: string, modal: string, outcome: 'primary' | 'close'): Promise<string> {
  const user = await t.app.get(USERS).create(tenantId, { email: `${modal}-${tenantId.slice(-1)}@example.com` });
  const events = t.app.get(MODAL_EVENTS);
  const shown = shownEvent(modal);
  await events.recordShown(tenantId, { userId: user.id }, shown);
  await events.recordClosed(tenantId, { userId: user.id }, { ...shown, event: 'closed', outcome });
  return user.id;
}

describe('GET /v1/console/modals', () => {
  it('counts the shows of each modal of the tenant of the operator', async () => {
    await boot();
    await userWithShow(T1, 'welcome', 'primary');
    await userWithShow(T2, 'welcome', 'close');
    const res = await t.call(READER, '/v1/console/modals');
    const { rows } = (await res.json()) as { rows: ModalTotalsView[] };
    expect(rows).toEqual([
      { modal: 'welcome', shown: 1, primary: 1, secondary: 0, close: 0, left: 0, replaced: 0, none: 0 },
      { modal: 'offer', shown: 0, primary: 0, secondary: 0, close: 0, left: 0, replaced: 0, none: 0 },
    ]);
  });

  it('refuses an operator without modals.read', async () => {
    await boot();
    expect((await t.call(PLAIN, '/v1/console/modals')).status).toBe(403);
  });

  it('refuses a span whose start is not before its end', async () => {
    await boot();
    const res = await t.call(READER, '/v1/console/modals?from=2026-03-02T00:00:00Z&to=2026-03-01T00:00:00Z');
    expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([400, 'modals.span.invalid']);
  });
});

describe('GET /v1/console/users/:id/modals', () => {
  it('lists the modals that the user saw', async () => {
    await boot();
    const ada = await userWithShow(T1, 'offer', 'close');
    const res = await t.call(READER, `/v1/console/users/${ada}/modals`);
    const { rows } = (await res.json()) as { rows: UserModalView[] };
    expect(rows.map((r) => [r.modal, r.outcome, r.surface])).toEqual([['offer', 'close', 'web']]);
  });

  it('shows nothing of a user of another tenant', async () => {
    await boot();
    const other = await userWithShow(T2, 'offer', 'close');
    const { rows } = (await (await t.call(READER, `/v1/console/users/${other}/modals`)).json()) as { rows: UserModalView[] };
    expect(rows).toEqual([]);
  });
});
