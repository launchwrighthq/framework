// The Email Routing rules that send an address to a Worker
// (https://developers.cloudflare.com/api/resources/email_routing/). The API token needs Zone Read
// and Email Routing Rules Edit on the zone of each address.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { CloudflareApi } from './cloudflare-api.mts';

interface ZoneWire {
  id: string;
  name: string;
}

interface RuleWire {
  id: string;
  name?: string;
  enabled?: boolean;
  matchers?: Array<{ type: string; field?: string; value?: string }>;
  actions?: Array<{ type: string; value?: string[] }>;
}

/** What a deploy did to the Email Routing rule of an address. */
export type EmailRuleChange = 'created' | 'updated' | 'unchanged';

/** One address and the zone that holds its domain. */
export interface EmailRoute {
  address: string;
  zoneId: string;
  zoneName: string;
}

/** The domain of `address`, lower case. Throws `edge.compute.emailRoute` when it has none. */
function domainOf(address: string): string {
  const at = address.lastIndexOf('@');
  const domain = at < 1 ? '' : address.slice(at + 1).toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) {
    throw new LaunchwrightError('edge.compute.emailRoute', `"${address}" is not a mail address with a domain`, { context: { address } });
  }
  return domain;
}

/** The zone of `address`: the zone of its domain, else of each parent domain, down to two labels. */
async function zoneOf(api: CloudflareApi, address: string): Promise<ZoneWire> {
  const labels = domainOf(address).split('.');
  for (let i = 0; i <= labels.length - 2; i++) {
    const name = labels.slice(i).join('.');
    const zones = await api.call<ZoneWire[]>('GET', `/zones?name=${encodeURIComponent(name)}`);
    const zone = zones.find((z) => z.name === name);
    if (zone !== undefined) return zone;
  }
  throw new LaunchwrightError('edge.compute.emailRoute', `No Cloudflare zone of this API token holds the domain of ${address}`, { context: { address } });
}

/**
 * The zone of each address. Throws `edge.compute.emailRouting` when Email Routing is off for a
 * zone, so the deploy stops before it uploads the Worker.
 */
export async function emailRoutes(api: CloudflareApi, addresses: readonly string[]): Promise<EmailRoute[]> {
  const out: EmailRoute[] = [];
  for (const address of addresses) {
    const zone = await zoneOf(api, address);
    const settings = await api.call<{ enabled?: boolean; status?: string }>('GET', `/zones/${encodeURIComponent(zone.id)}/email/routing`);
    if (settings.enabled !== true) {
      throw new LaunchwrightError(
        'edge.compute.emailRouting',
        `Email Routing is off for the Cloudflare zone ${zone.name}, so mail to ${address} cannot reach the Worker. Turn on Email Routing for the zone in the Cloudflare dashboard, then deploy again.`,
        { context: { address, zone: zone.name, status: settings.status ?? null } },
      );
    }
    out.push({ address, zoneId: zone.id, zoneName: zone.name });
  }
  return out;
}

function sendsTo(rule: RuleWire, address: string): boolean {
  return (rule.matchers ?? []).some((m) => m.type === 'literal' && m.field === 'to' && m.value?.toLowerCase() === address.toLowerCase());
}

function isCurrent(rule: RuleWire, worker: string): boolean {
  const actions = rule.actions ?? [];
  return rule.enabled === true && actions.length === 1 && actions[0]?.type === 'worker' && actions[0].value?.length === 1 && actions[0].value[0] === worker;
}

const RULE_PAGE = 50;

/** The rule with a literal matcher on `address`, page by page. A page with fewer rules is the last. */
async function ruleOf(api: CloudflareApi, base: string, address: string): Promise<RuleWire | undefined> {
  for (let page = 1; ; page++) {
    const rules = await api.call<RuleWire[]>('GET', `${base}?page=${page}&per_page=${RULE_PAGE}`);
    const found = rules.find((r) => sendsTo(r, address));
    if (found !== undefined || rules.length < RULE_PAGE) return found;
  }
}

/**
 * Creates the rule that sends `route.address` to the Worker `worker`, or updates the rule of that
 * address. A rule that already sends it to `worker` stays as it is. Gives what it did.
 */
export async function writeEmailRoute(api: CloudflareApi, route: EmailRoute, worker: string): Promise<EmailRuleChange> {
  const base = `/zones/${encodeURIComponent(route.zoneId)}/email/routing/rules`;
  const found = await ruleOf(api, base, route.address);
  if (found !== undefined && isCurrent(found, worker)) return 'unchanged';
  const body = {
    name: found?.name ?? `${route.address} to Worker ${worker}`,
    enabled: true,
    matchers: [{ type: 'literal', field: 'to', value: route.address }],
    actions: [{ type: 'worker', value: [worker] }],
  };
  if (found === undefined) {
    await api.call('POST', base, body);
    return 'created';
  }
  await api.call('PUT', `${base}/${encodeURIComponent(found.id)}`, body);
  return 'updated';
}
