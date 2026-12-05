// Cloudflare API tokens with least privilege per tool: list, create, roll and delete
// (https://developers.cloudflare.com/api/resources/user/subresources/tokens/). The token of
// `edge.providers.cloudflare` needs the permission "API Tokens Write".
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { CloudflareApi } from './cloudflare-api.mts';

export interface TokenSummary {
  id: string;
  name: string;
  status: string;
  expiresOn?: string;
}

interface TokenWire {
  id: string;
  name: string;
  status?: string;
  expires_on?: string;
  value?: string;
}

interface PermissionGroupWire {
  id: string;
  name: string;
  scopes?: string[];
}

export interface CreateTokenInput {
  name: string;
  /** Permission group names, for example `Workers Scripts Write`, `DNS Write`. */
  permissions: readonly string[];
  /** The account of the account-scoped permissions. */
  accountId?: string;
  /** The zones of the zone-scoped permissions. */
  zoneIds?: readonly string[];
  /** An RFC 3339 time after which the token stops working. */
  expiresOn?: string;
}

const ACCOUNT_SCOPE = 'com.cloudflare.api.account';
const ZONE_SCOPE = 'com.cloudflare.api.account.zone';

/** Manages the API tokens of the Cloudflare user. A token value is returned once and never logged. */
export class CloudflareTokens {
  constructor(private readonly api: CloudflareApi) {}

  async list(): Promise<TokenSummary[]> {
    const rows = await this.api.call<TokenWire[]>('GET', '/user/tokens');
    return rows.map((t) => ({ id: t.id, name: t.name, status: t.status ?? 'unknown', ...(t.expires_on !== undefined ? { expiresOn: t.expires_on } : {}) }));
  }

  /** The id of a token by its id or its name. Throws `edge.tokens.unknown` or `edge.tokens.ambiguous`. */
  async resolve(idOrName: string): Promise<string> {
    const rows = await this.list();
    const byId = rows.find((t) => t.id === idOrName);
    if (byId !== undefined) return byId.id;
    const named = rows.filter((t) => t.name === idOrName);
    if (named.length === 1 && named[0] !== undefined) return named[0].id;
    if (named.length > 1) throw new LaunchwrightError('edge.tokens.ambiguous', `${named.length} tokens are named "${idOrName}". Pass the id.`, { context: { name: idOrName } });
    throw new LaunchwrightError('edge.tokens.unknown', `No token has the id or the name "${idOrName}"`, { context: { token: idOrName } });
  }

  /**
   * Creates a token with the named permission groups. An account-scoped group covers `accountId`,
   * a zone-scoped group covers each of `zoneIds`. Gives the id and the value.
   */
  async create(input: CreateTokenInput): Promise<{ id: string; value: string }> {
    const groups = await this.api.call<PermissionGroupWire[]>('GET', '/user/tokens/permission_groups');
    const account: Array<{ id: string }> = [];
    const zone: Array<{ id: string }> = [];
    for (const name of input.permissions) {
      const group = groups.find((g) => g.name === name);
      if (group === undefined) throw new LaunchwrightError('edge.tokens.permission', `Cloudflare has no permission group "${name}"`, { context: { permission: name } });
      if ((group.scopes ?? []).includes(ZONE_SCOPE)) zone.push({ id: group.id });
      else account.push({ id: group.id });
    }
    const policies: Array<Record<string, unknown>> = [];
    if (account.length > 0) {
      if (input.accountId === undefined) throw new LaunchwrightError('edge.tokens.scope', 'An account permission needs the account id (edge.providers.cloudflare.accountId)');
      policies.push({ effect: 'allow', resources: { [`${ACCOUNT_SCOPE}.${input.accountId}`]: '*' }, permission_groups: account });
    }
    if (zone.length > 0) {
      const zones = input.zoneIds ?? [];
      if (zones.length === 0) throw new LaunchwrightError('edge.tokens.scope', 'A zone permission needs a zone id (--zone or edge.providers.cloudflare.zoneId)');
      policies.push({ effect: 'allow', resources: Object.fromEntries(zones.map((z) => [`${ZONE_SCOPE}.${z}`, '*'])), permission_groups: zone });
    }
    const out = await this.api.call<TokenWire>('POST', '/user/tokens', { name: input.name, policies, ...(input.expiresOn !== undefined ? { expires_on: input.expiresOn } : {}) });
    if (out.value === undefined) throw new LaunchwrightError('edge.tokens.value', `Cloudflare created the token ${out.id} without a value`, { context: { id: out.id } });
    return { id: out.id, value: out.value };
  }

  /** Gives the token a new value. The old value stops working. */
  async roll(idOrName: string): Promise<{ id: string; value: string }> {
    const id = await this.resolve(idOrName);
    const value = await this.api.call<string>('PUT', `/user/tokens/${encodeURIComponent(id)}/value`, {});
    return { id, value };
  }

  async delete(idOrName: string): Promise<string> {
    const id = await this.resolve(idOrName);
    await this.api.call('DELETE', `/user/tokens/${encodeURIComponent(id)}`);
    return id;
  }
}
