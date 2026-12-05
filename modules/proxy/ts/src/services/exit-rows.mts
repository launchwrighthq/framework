// One `proxy.exits` row and its endpoint. The password reaches the row only sealed.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { ProxyEndpoint, type ProxyScheme } from '../drivers/proxy/contract.mts';
import type { proxyExits } from '../schema.mts';

/** The part of the `secrets` sealed box that the pool uses. `SealedBox` of `@launchwrighthq/secrets` fits it. */
export interface SecretBox {
  seal(plain: string, aad: string): string;
  open(sealed: string, aad: string): string;
}

export type ExitRow = typeof proxyExits.$inferSelect;
export type ExitValues = typeof proxyExits.$inferInsert;

/** The row id of an exit: `<profile>:<external_id>`. */
export function exitIdOf(profile: string, externalId: string): string {
  return `${profile}:${externalId}`;
}

/** The AAD of a sealed secret, so a sealed value that moves to another row does not open. */
export function secretAad(exitId: string): string {
  return `proxy.exits.secret:${exitId}`;
}

/** The plain password of a row. Throws `proxy.exit.sealed` when the sealed value does not open. */
export function openSecret(row: Pick<ExitRow, 'id' | 'profile' | 'secret'>, box: SecretBox): string | undefined {
  if (row.secret === null) return undefined;
  try {
    return box.open(row.secret, secretAad(row.id));
  } catch (cause) {
    throw new LaunchwrightError('proxy.exit.sealed', 'The sealed secret of a proxy exit does not open; check secrets.sealed.key', {
      cause,
      context: { profile: row.profile, exit: row.id },
    });
  }
}

/** The endpoint of a row, with the opened password. */
export function endpointOf(row: ExitRow, box: SecretBox): ProxyEndpoint {
  const password = openSecret(row, box);
  return new ProxyEndpoint({
    id: row.externalId,
    profile: row.profile,
    driver: row.driver,
    scheme: row.scheme as ProxyScheme,
    host: row.host,
    port: row.port,
    ...(row.username !== null ? { username: row.username } : {}),
    ...(password !== undefined ? { password } : {}),
    ...(row.country !== null ? { country: row.country } : {}),
    ...(row.exitIp !== null ? { exitIp: row.exitIp } : {}),
  });
}

/** True when the endpoint or the secret of `row` differs from `proxy`. */
export function endpointChanged(row: ExitRow, proxy: ProxyEndpoint, box: SecretBox): boolean {
  return (
    row.scheme !== proxy.scheme ||
    row.host !== proxy.host ||
    row.port !== proxy.port ||
    row.username !== (proxy.username ?? null) ||
    openSecret(row, box) !== proxy.password
  );
}

/** The row values of an endpoint, the password sealed. */
export function valuesOf(proxy: ProxyEndpoint, box: SecretBox, extra: { plan?: string | undefined; expiresAt?: Date | undefined; now: Date }): ExitValues {
  const id = exitIdOf(proxy.profile, proxy.id);
  return {
    id,
    profile: proxy.profile,
    driver: proxy.driver,
    plan: extra.plan ?? null,
    externalId: proxy.id,
    scheme: proxy.scheme,
    host: proxy.host,
    port: proxy.port,
    exitIp: proxy.exitIp ?? null,
    country: proxy.country ?? null,
    username: proxy.username ?? null,
    secret: proxy.password === undefined ? null : box.seal(proxy.password, secretAad(id)),
    valid: true,
    expiresAt: extra.expiresAt ?? null,
    lastSeenAt: extra.now,
    updatedAt: extra.now,
  };
}
