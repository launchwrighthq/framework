// Markdown docs per endpoint and per version, docs page data and `llms.txt`.
import type { VersionConfig } from '../config.mts';
import type { Catalogue, CatalogueEntry } from './catalogue.mts';
import type { EndpointExample } from './endpoint.mts';
import { accessOf, type JsonSchema, jsonSchema, splitInput, tagOf, UPLOAD_TYPE } from './openapi.mts';

/** A short type name of a JSON Schema, for a docs table. */
export function typeText(s: JsonSchema | undefined): string {
  if (s === undefined) return 'any';
  if (Array.isArray(s.enum)) return (s.enum as unknown[]).map((v) => JSON.stringify(v)).join(' \\| ');
  if (s.const !== undefined) return JSON.stringify(s.const);
  const variants = (s.anyOf ?? s.oneOf) as JsonSchema[] | undefined;
  if (Array.isArray(variants)) return variants.map(typeText).join(' \\| ');
  if (s.type === 'array') return `${typeText(s.items as JsonSchema | undefined)}[]`;
  if (Array.isArray(s.type)) return s.type.join(' \\| ');
  if (typeof s.format === 'string') return `${String(s.type ?? 'string')} (${s.format})`;
  return typeof s.type === 'string' ? s.type : 'any';
}

const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function fieldRows(title: string, rows: Array<{ name: string; schema: JsonSchema; required: boolean }>): string[] {
  if (rows.length === 0) return [];
  return [
    `**${title}**`,
    '',
    '| Field | Type | Required | Description |',
    '|---|---|---|---|',
    ...rows.map((r) => `| \`${r.name}\` | ${typeText(r.schema)} | ${r.required ? 'yes' : 'no'} | ${cell(r.schema.description ?? '')} |`),
    '',
  ];
}

/** The request of an example given by its parts: the request line, then the JSON body. */
function exampleRequest(entry: CatalogueEntry, example: EndpointExample): string[] {
  const path = entry.path.replace(/:([A-Za-z0-9_]+)/g, (_, name: string) => encodeURIComponent(example.params?.[name] ?? `:${name}`));
  const query = new URLSearchParams(example.query ?? {}).toString();
  const lines = ['Request:', '', '```http', `${entry.method} ${path}${query === '' ? '' : `?${query}`}`, '```', ''];
  if (example.body !== undefined) lines.push('```json', JSON.stringify(example.body, null, 2), '```', '');
  return lines;
}

/** The access rule in words: the permission, and the auth methods when no permission says who may call. */
function accessText(entry: CatalogueEntry): string {
  const { permission, auth } = accessOf(entry);
  if (permission !== null) return `Permission: \`${permission}\`.`;
  if (auth.length === 0) return 'Permission: none (public).';
  return `Permission: none. Auth: ${auth.map((a) => `\`${a}\``).join(' or ')}.`;
}

/** The Markdown page of one endpoint. */
export function endpointMarkdown(entry: CatalogueEntry, level = 2): string {
  const ep = entry.endpoint;
  const h = '#'.repeat(level);
  const split = splitInput(entry);
  const body = split.body;
  const bodyRows =
    body?.properties === undefined
      ? []
      : Object.entries(body.properties).map(([name, schema]) => ({ name, schema, required: (body.required ?? []).includes(name) }));
  const facts = [
    accessText(entry),
    ...(ep.mcp !== false ? [`MCP tool: \`${entry.tool}\`${ep.mcp.confirm ? ', needs `confirm: true`' : ''}.`] : []),
    ...(ep.rateLimit !== undefined ? [`Rate limit: ${ep.rateLimit} per caller.`] : []),
    ...(ep.audit !== false ? ['Each call writes an audit row.'] : []),
    ...(ep.deprecated ? ['Deprecated.'] : []),
  ];
  const lines = [
    `${h} ${ep.title ?? ep.summary}`,
    '',
    ...(ep.title !== undefined ? [ep.summary, ''] : []),
    `\`${entry.method} ${entry.path}\``,
    '',
    ...(ep.description ? [ep.description, ''] : []),
    facts.join(' '),
    '',
    ...fieldRows('Path', split.path.map((p) => ({ ...p, required: true }))),
    ...fieldRows('Query', split.query),
    ...fieldRows('Body (JSON)', bodyRows),
    ...(ep.upload !== undefined ? [`**Body (\`${UPLOAD_TYPE[ep.upload]}\`)**`, '', ep.upload === 'binary' ? 'The body is the file.' : 'The body is a form with the files.', ''] : []),
  ];
  if (body !== undefined && body.properties === undefined) lines.push('**Body (JSON)**', '', '```json', JSON.stringify(body, null, 2), '```', '');
  if (ep.output !== undefined) lines.push(`**Answer**${ep.status === 200 ? '' : ` (${ep.status})`}`, '', '```json', JSON.stringify(jsonSchema(ep.output, 'output'), null, 2), '```', '');
  for (const [i, example] of ep.examples.entries()) {
    lines.push(`**Example${ep.examples.length > 1 ? ` ${i + 1}` : ''}${example.title ? `: ${example.title}` : ''}**`, '');
    if (example.input !== undefined) lines.push('Request:', '', '```json', JSON.stringify(example.input, null, 2), '```', '');
    else if (example.params !== undefined || example.query !== undefined || example.body !== undefined) lines.push(...exampleRequest(entry, example));
    if (example.output !== undefined) lines.push(`Answer (${example.status ?? ep.status}):`, '', '```json', JSON.stringify(example.output, null, 2), '```', '');
  }
  if (ep.errors.length > 0) {
    lines.push('**Errors**', '', '| Status | Code | When |', '|---|---|---|', ...ep.errors.map((e) => `| ${e.status} | \`${e.code}\` | ${cell(e.description)} |`), '');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** One docs page: the data a docs site renders. */
export interface DocsPage {
  id: string;
  tool: string;
  version?: string;
  group: string;
  method: string;
  path: string;
  /** Set when the endpoint has its own `title`. */
  title?: string;
  summary: string;
  permission: string | null;
  deprecated: boolean;
  markdown: string;
}

/** The docs pages of every entry, in catalogue order. */
export function docsPages(catalogue: Catalogue): DocsPage[] {
  return catalogue.entries.map((entry) => ({
    id: entry.id,
    tool: entry.tool,
    ...(entry.version !== undefined ? { version: entry.version } : {}),
    group: tagOf(entry),
    method: entry.method,
    path: entry.path,
    ...(entry.endpoint.title !== undefined ? { title: entry.endpoint.title } : {}),
    summary: entry.endpoint.summary,
    permission: accessOf(entry).permission,
    deprecated: entry.endpoint.deprecated,
    markdown: endpointMarkdown(entry),
  }));
}

export interface DocsOptions {
  title: string;
  description?: string;
  /** The origin and route prefix of the docs routes, for example `https://api.example.com`. */
  baseUrl: string;
  versions?: Record<string, VersionConfig>;
}

function stateLine(state: VersionConfig | undefined): string | undefined {
  if (state === undefined || state.status === 'active') return undefined;
  const parts = [`This version is ${state.status}.`];
  if (state.sunset !== undefined) parts.push(`Sunset: ${state.sunset}.`);
  if (state.replacement !== undefined) parts.push(`Use ${state.replacement}.`);
  return parts.join(' ');
}

/** The Markdown reference of one version, grouped by tag. */
export function versionMarkdown(catalogue: Catalogue, version: string, opts: DocsOptions): string {
  const state = stateLine(opts.versions?.[version]);
  const lines = [`# ${opts.title} ${version}`, '', ...(opts.description ? [opts.description, ''] : []), ...(state ? [state, ''] : [])];
  const groups = new Map<string, CatalogueEntry[]>();
  for (const entry of catalogue.of(version)) groups.set(tagOf(entry), [...(groups.get(tagOf(entry)) ?? []), entry]);
  for (const [group, entries] of [...groups].sort(([a], [b]) => (a < b ? -1 : 1))) {
    lines.push(`## ${group}`, '');
    for (const entry of entries) lines.push(endpointMarkdown(entry, 3));
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** `llms.txt` (llmstxt.org): the title, the summary, then per version the OpenAPI document and one link per endpoint. */
export function llmsTxt(catalogue: Catalogue, opts: DocsOptions): string {
  const lines = [`# ${opts.title}`, ''];
  if (opts.description) lines.push(`> ${opts.description}`, '');
  for (const version of catalogue.versions) {
    if (opts.versions?.[version]?.status === 'retired') continue;
    const state = stateLine(opts.versions?.[version]);
    lines.push(`## ${version}`, '', ...(state ? [state, ''] : []));
    lines.push(`- [OpenAPI document](${opts.baseUrl}/openapi/${version}.json): OpenAPI 3.1`);
    lines.push(`- [Reference](${opts.baseUrl}/docs/${version}.md): every endpoint in Markdown`);
    for (const entry of catalogue.of(version)) {
      lines.push(`- [${entry.endpoint.summary}](${opts.baseUrl}/docs/${version}/${entry.tool}.md): \`${entry.method} ${entry.path}\``);
    }
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}
