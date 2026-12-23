// The entries of the partner API catalogue. An entry names its method, its path under
// `/v1/partner`, its MCP tool, the partner leaf it needs, its cost class and its write traits. Most
// entries take the input, the output and the handler of a twin route, so the console and the API
// run one handler.
import type { EndpointErrorDoc, EndpointExample } from '@launchwrighthq/api';
import type { TwinEndpoint } from '@launchwrighthq/console';
import type { Method, RequestContext } from '@launchwrighthq/http';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { PartnerOrg, PartnerScope } from '../../partner/services/kind.mts';
import type { CostClass } from '../../services/api-access.mts';
import type { PartnerCaller } from './door.mts';

/** The groups of the reference, in its order, with their headings. */
export const API_GROUPS = {
  account: 'Account',
  links: 'Links',
  stats: 'Stats',
  content: 'Content',
  campaigns: 'Campaigns',
  landings: 'Landings',
  users: 'Users',
  payments: 'Payments and payouts',
  events: 'Events and deliveries',
  goals: 'Goals',
  integrations: 'Integrations and postbacks',
  tags: 'Tags',
  broadcasts: 'Broadcasts',
  realtime: 'Realtime',
  bots: 'Bots',
  domains: 'Domains',
  requests: 'Requests',
} as const;
export type ApiGroup = keyof typeof API_GROUPS;

type AnyObject = z.ZodObject<z.ZodRawShape>;

/** The length of an `Idempotency-Key` of a write. The first answer stays 24 hours (`api.idempotency.ttlHours`). */
export const API_KEY_LENGTH = { minLength: 8, maxLength: 128 } as const;
/** The path of the partner API under the version. */
export const PARTNER_API_PREFIX = '/partner';

/** What a handler gets. `caller` is null on a proxy tool of the operator, whose scope is the operator view. */
export interface EntryCall<I = any> {
  input: I;
  ctx: RequestContext;
  scope: PartnerScope;
  caller: PartnerCaller | null;
}

export interface PartnerApiEntry {
  readonly group: ApiGroup;
  readonly method: Method;
  /** The path under `/v1/partner`, such as `/links/:id`. */
  readonly path: string;
  /** The MCP tool and the operation id, in snake case. */
  readonly tool: string;
  /** The partner leaf that a caller needs, or a list of which any one admits. Null: any caller of the partner. */
  readonly leaf: string | readonly string[] | null;
  readonly cost: CostClass;
  /** A partner switch that the entry needs: off answers 404, as a missing route. */
  readonly feature?: 'payments' | 'campaigns' | 'bots' | 'broadcasts';
  /** The MCP tool needs `confirm: true`: the change cannot be undone. */
  readonly confirm?: boolean;
  /** The step of a two-step write: `prepare` gives a one-time code, `confirm` spends it. */
  readonly twoStep?: 'prepare' | 'confirm';
  /** True: no proxy tool of the operator, such as a payout request. */
  readonly partnerOnly?: boolean;
  /** The operator leaf of the proxy tool: the one of the console page of this entry. Default: `partners.write` for a write, else `partners.read`. */
  readonly operatorLeaf?: string;
  readonly summary: string;
  readonly description?: string;
  readonly input?: AnyObject;
  readonly output?: z.ZodType;
  readonly examples?: EndpointExample[];
  readonly errors?: EndpointErrorDoc[];
  handle(call: EntryCall): unknown;
}

/** True for an entry that changes data. */
export const isWrite = (e: Pick<PartnerApiEntry, 'method'>): boolean => e.method !== 'GET';

const TOOL = /^[a-z][a-z0-9_]{1,63}$/;

/** An entry with the defaults: cost `write` for a write, else `light`. A bad tool name throws `partners.api.entry`. */
export function apiEntry(def: Omit<PartnerApiEntry, 'cost'> & { cost?: CostClass }): PartnerApiEntry {
  if (!TOOL.test(def.tool) || !def.path.startsWith('/')) {
    throw new LaunchwrightError('partners.api.entry', `Partner API entry ${def.tool}: a tool is snake case and a path starts with /.`, { context: { tool: def.tool } });
  }
  return Object.freeze({ ...def, cost: def.cost ?? (isWrite(def) ? 'write' : 'light') });
}

/** An entry that runs a twin route: its method, input, output, summary and handler. */
export function fromTwin(
  twin: TwinEndpoint<PartnerOrg>,
  meta: Omit<PartnerApiEntry, 'cost' | 'method' | 'summary' | 'input' | 'output' | 'handle'> & { cost?: CostClass; summary?: string },
): PartnerApiEntry {
  const def = twin.def;
  return apiEntry({
    ...meta,
    method: twin.method,
    summary: meta.summary ?? def.summary,
    ...(meta.description === undefined && def.description !== undefined ? { description: def.description } : {}),
    ...(def.input !== undefined ? { input: def.input } : {}),
    ...(def.output !== undefined ? { output: def.output } : {}),
    handle: ({ input, ctx, scope }) => def.handle({ input, ctx, scope }),
  });
}

/**
 * The entries of the product, such as its content entries. A product registers them in
 * `register()`, after the partner API provider. A second entry of one tool throws
 * `partners.api.entry.duplicate`.
 */
export class PartnerApiEntryRegistry {
  private readonly entries: PartnerApiEntry[] = [];

  register(...entries: PartnerApiEntry[]): this {
    for (const entry of entries) {
      if (this.entries.some((e) => e.tool === entry.tool)) {
        throw new LaunchwrightError('partners.api.entry.duplicate', `Partner API tool ${entry.tool} is registered twice.`, { context: { tool: entry.tool } });
      }
      this.entries.push(entry);
    }
    return this;
  }

  list(): readonly PartnerApiEntry[] {
    return this.entries;
  }
}
