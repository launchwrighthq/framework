import { DB } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONSOLE_LINKS, consoleLinks } from '../../../src/index.mts';
import { sha256Hex } from '../../../src/services/crypto.mts';
import { TENANT } from '../../support/app.mts';
import { type ConsoleTestApp, consoleApp, LOGIN_AS_MS, LOGIN_MS } from '../../support/console-kinds.mts';

let clock: FakeClock;
let c: ConsoleTestApp;

beforeEach(async () => {
  clock = fakeClock('2026-12-13T10:00:00Z');
  c = await consoleApp(clock);
});

afterEach(async () => {
  await c.t.close();
});

describe('ConsoleLinkService.mint', () => {
  it('stores only the SHA-256 of a 16-byte token and gives the enter URL of the kind host', async () => {
    const links = c.t.app.get(CONSOLE_LINKS);
    const minted = await links.mint({ tenantId: TENANT, kind: 'partner_login', userId: c.owner, principalId: 'org-1', mintedBy: c.operator });
    expect(minted.token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(Buffer.from(minted.token, 'base64url')).toHaveLength(16);
    expect(minted.url).toBe(`https://app.example.com/enter#t=${minted.token}`);
    const [row] = await c.t.app.get(DB).select().from(consoleLinks).where(eq(consoleLinks.id, minted.row.id));
    expect(row).toMatchObject({ tokenHash: sha256Hex(minted.token), kind: 'partner_login', consoleKind: 'partner', intent: { mintedBy: c.operator } });
    expect(row?.expiresAt.getTime()).toBe(clock.now() + LOGIN_MS);
  });

  it('gives each link kind the life that its console kind registered', async () => {
    const minted = await c.t.app.get(CONSOLE_LINKS).mint({ tenantId: TENANT, kind: 'partner_login_as', userId: c.owner, mintedBy: c.operator });
    expect(minted.row.expiresAt.getTime()).toBe(clock.now() + LOGIN_AS_MS);
  });

  it('refuses a login-as link kind without the minting operator', async () => {
    const err = await c.t.app
      .get(CONSOLE_LINKS)
      .mint({ tenantId: TENANT, kind: 'partner_login_as', userId: c.owner })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect((err as LaunchwrightError).code).toBe('auth.console-link.operator');
  });

  it('refuses a link kind that no console kind registered', async () => {
    const err = await c.t.app
      .get(CONSOLE_LINKS)
      .mint({ tenantId: TENANT, kind: 'unknown_login', userId: c.owner })
      .catch((e: unknown) => e);
    expect((err as LaunchwrightError).code).toBe('auth.console-link.kind');
  });
});

describe('ConsoleLinkService.spend', () => {
  it('spends a link once and gives null to the second spend', async () => {
    const links = c.t.app.get(CONSOLE_LINKS);
    const { token, row } = await links.mint({ tenantId: TENANT, kind: 'partner_login', userId: c.owner });
    expect((await links.spend('partner', token))?.id).toBe(row.id);
    expect(await links.spend('partner', token)).toBeNull();
  });

  it('refuses a link at the end of its life and keeps it before', async () => {
    const links = c.t.app.get(CONSOLE_LINKS);
    const late = await links.mint({ tenantId: TENANT, kind: 'partner_login', userId: c.owner });
    const early = await links.mint({ tenantId: TENANT, kind: 'partner_login', userId: c.owner });
    await clock.advance(LOGIN_MS - 1);
    expect(await links.spend('partner', early.token)).not.toBeNull();
    await clock.advance(1);
    expect(await links.spend('partner', late.token)).toBeNull();
  });

  it('refuses a link of another console kind and leaves it unspent', async () => {
    const links = c.t.app.get(CONSOLE_LINKS);
    const { token } = await links.mint({ tenantId: TENANT, kind: 'partner_login', userId: c.owner });
    expect(await links.spend('agency', token)).toBeNull();
    expect(await links.spend('partner', token)).not.toBeNull();
  });

  it('refuses a malformed token without a query result', async () => {
    expect(await c.t.app.get(CONSOLE_LINKS).spend('partner', 'not a token')).toBeNull();
  });
});

describe('ConsoleLinkService.revokeOf', () => {
  it('spends the live links of a user in one console kind only', async () => {
    const links = c.t.app.get(CONSOLE_LINKS);
    const partner = await links.mint({ tenantId: TENANT, kind: 'partner_login', userId: c.owner, principalId: 'org-1' });
    const agency = await links.mint({ tenantId: TENANT, kind: 'agency_login', userId: c.owner });
    expect(await links.revokeOf({ tenantId: TENANT, consoleKind: 'partner', userId: c.owner })).toBe(1);
    expect(await links.spend('partner', partner.token)).toBeNull();
    expect(await links.spend('agency', agency.token)).not.toBeNull();
  });
});
