// Live check of the `contabo` server provider: the password grant, then list and status.
// It reads only. A Contabo server is a monthly contract paid in advance, so the test creates and
// cancels nothing. The API login must be a user without 2FA: with MFA on, the password grant
// answers 401 `invalid_grant`.
import { live, liveEnv } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';
import { ContaboServerProvider } from '../../../../src/drivers/server/contabo.mts';

live('contabo')('ContaboServerProvider', () => {
  it('lists the servers of the account and reads the status of one', async () => {
    const env = liveEnv(['CONTABO_CLIENT_ID', 'CONTABO_CLIENT_SECRET', 'CONTABO_API_USER', 'CONTABO_API_PASSWORD']);
    const provider = new ContaboServerProvider({
      clientId: env.CONTABO_CLIENT_ID,
      clientSecret: env.CONTABO_CLIENT_SECRET,
      username: env.CONTABO_API_USER,
      password: env.CONTABO_API_PASSWORD,
    });

    const servers = await provider.list();
    expect(servers.length, 'servers on the account').toBeGreaterThan(0);
    for (const s of servers) expect(s).toMatchObject({ provider: 'contabo', billing: 'monthly' });

    const first = servers[0]!;
    const status = await provider.status(first.id);
    expect(status).toMatchObject({ id: first.id, provider: 'contabo', type: first.type });
    expect(status.state).not.toBe('unknown');
  });
});
