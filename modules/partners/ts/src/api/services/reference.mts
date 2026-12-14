// The reference of the partner API for one caller: the Markdown page, the OpenAPI document and the
// contents of the docs page. Each lists only the entries that the caller may call, so a member
// sees the routes of its own leaves. The operator and the setup guide pass every entry.
import { apiSettings, type Catalogue, type CatalogueEntry, endpointMarkdown, openApiDocument } from '@launchwrighthq/api';
import type { RequestContext } from '@launchwrighthq/http';
import { API_LIMITS } from '../../services/api-access.mts';
import { API_KEYS_MAX } from '../../services/api-keys.mts';
import type { PartnerApi } from './build.mts';
import { API_GROUPS, API_KEY_LENGTH, type ApiGroup, isWrite, PARTNER_API_PREFIX, type PartnerApiEntry } from './catalogue.mts';

/** The title of the reference. */
export const REFERENCE_TITLE = 'Partner API';

/** The public origin of the API: config `api.baseUrl`, else the request origin. */
export function apiOrigin(ctx: RequestContext): string {
  return (apiSettings(ctx.container).baseUrl ?? ctx.url.origin).replace(/\/+$/, '');
}

/** The catalogue of the entries that `keep` admits. */
function narrowed(api: PartnerApi, keep: (e: PartnerApiEntry) => boolean): Catalogue {
  const entries = api.catalogue.entries.filter((c) => {
    const entry = api.entryOf(c.tool);
    return entry !== undefined && keep(entry);
  });
  return { entries, versions: api.catalogue.versions, of: (v) => entries.filter((e) => e.version === v), tool: (name) => entries.find((e) => e.tool === name) };
}

const groupOf = (api: PartnerApi, c: CatalogueEntry): ApiGroup => api.entryOf(c.tool)?.group ?? 'account';

const intro = (base: string): string[] => [
  `# ${REFERENCE_TITLE}`,
  '',
  `Base address: \`${base}/v1${PARTNER_API_PREFIX}\`. Send a key in every request: \`Authorization: Bearer lwp_...\`.`,
  '',
  '## Keys, limits and errors',
  '',
  `- A partner holds at most ${API_KEYS_MAX} keys. A \`read\` key calls the read routes; a write route answers 404 to it. A key acts with the live leaves of the person who made it.`,
  `- Each partner has hourly limits per cost class: light ${API_LIMITS.light}, heavy ${API_LIMITS.heavy}, write ${API_LIMITS.write}, unless its terms set others. Over a limit: 429 with \`Retry-After\`.`,
  `- A write takes \`Idempotency-Key\` of ${API_KEY_LENGTH.minLength} to ${API_KEY_LENGTH.maxLength} characters. A repeat with the same key and body gets the first answer for 24 hours.`,
  '- 401: an unknown or revoked key. 403: the partner is switched off. 404: a route the key may not call, or a missing row.',
  '',
];

/** The Markdown reference: the conventions, then each group in catalogue order. */
export function referenceMarkdown(api: PartnerApi, base: string, keep: (e: PartnerApiEntry) => boolean): string {
  const cat = narrowed(api, keep);
  const lines = intro(base);
  for (const [group, label] of Object.entries(API_GROUPS) as Array<[ApiGroup, string]>) {
    const entries = cat.entries.filter((c) => groupOf(api, c) === group);
    if (entries.length === 0) continue;
    lines.push(`## ${label}`, '', ...entries.map((c) => endpointMarkdown(c, 3)));
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** The OpenAPI 3.1 document, with the partner key as its security scheme and the leaf and cost of each operation. */
export function referenceOpenApi(api: PartnerApi, base: string, keep: (e: PartnerApiEntry) => boolean): Record<string, unknown> {
  const doc = openApiDocument(narrowed(api, keep), 'v1', { title: REFERENCE_TITLE, baseUrl: base });
  const paths = doc.paths as Record<string, Record<string, Record<string, unknown>>>;
  for (const ops of Object.values(paths)) {
    for (const op of Object.values(ops)) {
      const entry = api.entryOf(String(op.operationId));
      if (entry === undefined) continue;
      op['x-partner-leaf'] = entry.leaf;
      op['x-cost'] = entry.cost;
      if (entry.twoStep !== undefined) op['x-two-step'] = entry.twoStep;
    }
  }
  const components = doc.components as Record<string, unknown>;
  return { ...doc, components: { ...components, securitySchemes: { partnerKey: { type: 'http', scheme: 'bearer', description: 'Authorization: Bearer lwp_...' } } }, security: [{ partnerKey: [] }] };
}

/** One route of the docs page. */
export type ReferenceRoute = {
  tool: string;
  method: string;
  path: string;
  leaf: PartnerApiEntry['leaf'];
  cost: PartnerApiEntry['cost'];
  write: boolean;
  confirm: boolean;
  twoStep: PartnerApiEntry['twoStep'] | null;
  summary: string;
  markdown: string;
};

/** The contents of the docs page: each group with its routes, each route with its Markdown section. */
export function referenceContents(api: PartnerApi, keep: (e: PartnerApiEntry) => boolean): Array<{ group: ApiGroup; label: string; routes: ReferenceRoute[] }> {
  const cat = narrowed(api, keep);
  const out: Array<{ group: ApiGroup; label: string; routes: ReferenceRoute[] }> = [];
  for (const [group, label] of Object.entries(API_GROUPS) as Array<[ApiGroup, string]>) {
    const routes = cat.entries.flatMap((c): ReferenceRoute[] => {
      const e = api.entryOf(c.tool);
      if (e === undefined || e.group !== group) return [];
      return [{ tool: c.tool, method: c.method, path: c.path, leaf: e.leaf, cost: e.cost, write: isWrite(e), confirm: e.confirm === true, twoStep: e.twoStep ?? null, summary: e.summary, markdown: endpointMarkdown(c, 3) }];
    });
    if (routes.length > 0) out.push({ group, label, routes });
  }
  return out;
}
