// The provider: it needs `referrals`, and it registers the partner console kind in `auth` and in
// `console` with its link kinds, its host and the operator leaves.
import { CONSOLE_KINDS as AUTH_KINDS } from '@launchwrighthq/auth';
import { CONSOLE_KINDS } from '@launchwrighthq/console';
import type { App } from '@launchwrighthq/kernel';
import { registeredSchedules } from '@launchwrighthq/queue';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import { LOGIN_AS_IDLE_MS, PARTNER_LEAF_NAMES, PARTNER_LEAVES, PartnerLeafRegistry } from '../../src/index.mts';
import { RETENTION_TASK } from '../../src/jobs/retention.job.mts';
import { bootApp, PARTNER_HOST } from '../support/app.mts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let app: App | undefined;

afterEach(async () => {
  await app?.shutdown();
  app = undefined;
});

describe('partnersProvider', () => {
  it('refuses to boot an app without the referrals module', async () => {
    await expect(bootApp({ without: 'referrals' })).rejects.toMatchObject({ code: 'kernel.provider.missing' });
  });

  it('registers the partner kind in auth with five link kinds and their lives', async () => {
    app = await bootApp();
    const kind = app.get(AUTH_KINDS).get('partner');
    expect(kind).toMatchObject({ audience: 'partner', host: PARTNER_HOST });
    expect(kind.links).toEqual({
      partner_login: { lifeMs: 5 * MINUTE },
      partner_welcome: { lifeMs: 4 * HOUR },
      partner_member_invite: { lifeMs: 4 * HOUR },
      partner_operator_link: { lifeMs: 4 * HOUR },
      partner_login_as: { lifeMs: MINUTE, loginAs: { idleMs: LOGIN_AS_IDLE_MS } },
    });
  });

  it('registers the partner kind in console with its prefixes and every leaf', async () => {
    app = await bootApp();
    const kind = app.get(CONSOLE_KINDS).get('partner');
    expect(kind).toMatchObject({ prefix: '/partner-console', operatorPrefix: '/console/partners', audience: 'partner', host: PARTNER_HOST });
    expect(kind.leaves()).toEqual([...PARTNER_LEAF_NAMES]);
  });

  it('counts a product leaf among the leaves of the console kind', async () => {
    app = await bootApp({ register: (a) => a.instance(PARTNER_LEAVES, new PartnerLeafRegistry().register('reports.read')) });
    expect(app.get(CONSOLE_KINDS).get('partner').leaves()).toContain('reports.read');
  });

  it('takes its cron schedule back at shutdown', async () => {
    const names = () => registeredSchedules().map((s) => s.name);
    app = await bootApp();
    expect(names()).toContain(RETENTION_TASK);
    await app.shutdown();
    app = undefined;
    expect(names()).not.toContain(RETENTION_TASK);
  });

  it('registers the operator leaves in rbac', async () => {
    app = await bootApp();
    const leaves = app.get(PERMISSIONS).all();
    for (const leaf of ['partners.read', 'partners.write', 'partners.login_as', 'partners.broadcasts', 'partners.settlement', 'partners.bots']) expect(leaves).toContain(leaf);
  });
});
