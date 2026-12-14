// The address and the parameter table of a postback, and the request that they make for one fact.
// A GET sends the table as its query, a POST as a JSON body, both in the order of the table. An
// address may hold placeholders such as `{click_id}`; `{CLICKID}` and `{clickId}` name the same
// field, so the macro of a tracker pastes as it is. Pure: no database, no network.
import { z } from '@launchwrighthq/kernel';
import type { PostbackMethod, PostbackParam } from '../schema.mts';
import { partnerError } from './errors.mts';

/** The fields that a parameter can send. A fact that does not carry a field leaves its row out. */
export const POSTBACK_FIELDS = [
  'event',
  'partner',
  'sent_at',
  'link',
  'link_name',
  'user_id',
  'click_id',
  'goal',
  'amount',
  'currency',
  'payment_id',
  'first',
  'content',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'sub1',
  'sub2',
  'test',
] as const;
export type PostbackField = (typeof POSTBACK_FIELDS)[number];

/** The fields that say whose event it is. A postback names one of them. */
export const USER_FIELDS: readonly PostbackField[] = ['click_id', 'user_id'];

export const POSTBACK_URL_MAX = 2048;
export const PARAMS_MAX = 40;
export const PARAM_VALUE_MAX = 256;
const PARAM_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const LINK_PARAM = /^[A-Za-z0-9_]{1,24}$/;
const PLACEHOLDER = /\{([^{}]*)\}/g;

/** The values of one fact by field. */
export type FieldValues = Partial<Record<PostbackField, string | number | boolean>>;

export const postbackParamSchema = z.discriminatedUnion('source', [
  z.object({ name: z.string(), source: z.literal('field'), field: z.enum(POSTBACK_FIELDS) }),
  z.object({ name: z.string(), source: z.literal('value'), value: z.string() }),
  z.object({ name: z.string(), source: z.literal('map'), map: z.record(z.string(), z.string()) }),
  z.object({ name: z.string(), source: z.literal('param'), param: z.string() }),
]);

const squash = (name: string): string => name.toLowerCase().replace(/_/g, '');
const BY_SQUASHED = new Map<string, PostbackField>(POSTBACK_FIELDS.map((f) => [squash(f), f]));

/** The field of a placeholder name, or undefined for a name that is not a field. */
export const placeholderField = (name: string): PostbackField | undefined => BY_SQUASHED.get(squash(name));

const placeholdersIn = (url: string): string[] => [...url.matchAll(PLACEHOLDER)].map((m) => m[1] ?? '');

/** The rows of a new postback: one per field, under the name of the field. */
export function defaultParams(method: PostbackMethod): PostbackParam[] {
  const fields: readonly PostbackField[] = method === 'GET' ? ['event', 'click_id', 'goal', 'amount', 'currency', 'payment_id'] : POSTBACK_FIELDS;
  return fields.map((field) => ({ name: field, source: 'field', field }));
}

const refuse = (code: string, message: string, context: Record<string, unknown> = {}): never => {
  throw partnerError(400, `partners.postback.${code}`, message, context);
};

function checkAddress(url: string): void {
  if (url.length > POSTBACK_URL_MAX || url.includes('#')) refuse('url', 'The postback address is longer than 2048 characters or holds a fragment.');
  const unknown = placeholdersIn(url).find((n) => placeholderField(n) === undefined);
  if (unknown !== undefined) refuse('placeholder', `The placeholder {${unknown}} is not a field.`, { name: unknown });
  if (!URL.canParse(url)) refuse('url', 'The postback address is not a URL.');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || /\{|%7b/i.test(parsed.hostname) || parsed.username !== '' || parsed.password !== '') {
    refuse('url', 'A postback address uses https, a fixed host and no user name.');
  }
}

/** The first problem of an address and its table, as a 400 `partners.postback.<code>`. */
export function checkPostback(input: { url: string; params: readonly PostbackParam[] }): void {
  checkAddress(input.url);
  if (input.params.length > PARAMS_MAX) refuse('params', `A postback has ${PARAMS_MAX} parameters at most.`, { max: PARAMS_MAX });
  const seen = new Set<string>();
  for (const p of input.params) {
    if (!PARAM_NAME.test(p.name)) refuse('param_name', `The parameter name ${p.name} is not valid.`, { name: p.name });
    if (seen.has(p.name)) refuse('param_duplicate', `The parameter ${p.name} is in the table twice.`, { name: p.name });
    seen.add(p.name);
    const values = p.source === 'value' ? [p.value] : p.source === 'map' ? Object.values(p.map) : [];
    if (values.some((v) => v.length > PARAM_VALUE_MAX)) refuse('param_value', `A value of ${p.name} is longer than ${PARAM_VALUE_MAX} characters.`, { name: p.name });
    if (p.source === 'param' && !LINK_PARAM.test(p.param)) refuse('param_value', `The link parameter of ${p.name} is not valid.`, { name: p.name });
  }
  if (namedUserFields(input).length === 0) refuse('no_user', 'A postback sends the click id or the user id, in a row or in the address.');
}

/** The user fields that a postback names in its rows or its address. */
export function namedUserFields(postback: { url: string; params: readonly PostbackParam[] }): PostbackField[] {
  const named = [...postback.params.flatMap((p) => (p.source === 'field' ? [p.field] : [])), ...placeholdersIn(postback.url).flatMap((n) => placeholderField(n) ?? [])];
  return USER_FIELDS.filter((f) => named.includes(f));
}

/** True when a user field that the postback names has a value for this fact. */
export function namesTheUser(postback: { url: string; params: readonly PostbackParam[] }, values: FieldValues): boolean {
  return namedUserFields(postback).some((f) => values[f] !== undefined && values[f] !== '');
}

/** A GET carries every value as text: a flag as `1` or `0`. */
const asText = (v: string | number | boolean): string => (typeof v === 'boolean' ? (v ? '1' : '0') : String(v));

/** Fills each placeholder, URL-encoded. A field that the fact does not carry fills as empty. */
export function fillAddress(url: string, values: FieldValues): string {
  return url.replace(PLACEHOLDER, (whole, name: string) => {
    const field = placeholderField(name);
    if (field === undefined) return whole;
    const v = values[field];
    return encodeURIComponent(v === undefined ? '' : asText(v));
  });
}

/** One request as sent. `body` is null for a GET. */
export interface PostbackRequest {
  method: PostbackMethod;
  url: string;
  body: string | null;
}

/** The value of a row, or undefined to leave the row out. A link parameter that the user lacks is sent empty. */
function valueOf(p: PostbackParam, event: string, values: FieldValues, linkParams: Readonly<Record<string, string>>): string | number | boolean | undefined {
  if (p.source === 'field') return values[p.field as PostbackField];
  if (p.source === 'value') return p.value;
  if (p.source === 'param') return Object.hasOwn(linkParams, p.param) ? linkParams[p.param] : '';
  return p.map[event];
}

/** The request of one fact: `event` is the kind that the postback sends, the key of a map row. */
export function buildRequest(
  postback: { method: PostbackMethod; url: string; params: readonly PostbackParam[] },
  event: string,
  values: FieldValues,
  linkParams: Readonly<Record<string, string>> = {},
): PostbackRequest {
  const url = fillAddress(postback.url, values);
  const rows = postback.params.flatMap((p) => {
    const v = valueOf(p, event, values, linkParams);
    return v === undefined ? [] : [{ p, v }];
  });
  if (postback.method === 'POST') return { method: 'POST', url, body: JSON.stringify(Object.fromEntries(rows.map((r) => [r.p.name, r.v]))) };
  const sent = new URL(url);
  // An empty value is left out of a GET, except the value of a link parameter.
  const query = rows.filter((r) => r.v !== '' || r.p.source === 'param').map((r) => `${encodeURIComponent(r.p.name)}=${encodeURIComponent(asText(r.v))}`);
  sent.search = [sent.search.slice(1), ...query].filter((q) => q !== '').join('&');
  return { method: 'GET', url: sent.href, body: null };
}

/** The host of an address: the one part of it that a log line may hold. */
export const postbackHost = (url: string): string => (URL.canParse(url) ? new URL(url).host : '(not a URL)');

/** Sample values of a kind for the request preview and the test send. */
export function sampleValues(kind: string, slug: string, at: Date): FieldValues {
  const goal = /^goal\.(\d+)$/.exec(kind)?.[1];
  const paid = kind === 'user.paid' || kind === 'user.paid_first';
  return {
    event: kind,
    partner: slug,
    sent_at: at.toISOString(),
    link: 1,
    link_name: 'Default',
    user_id: '00000000-0000-4000-8000-000000000000',
    click_id: 'test-click',
    utm_source: 'test',
    test: true,
    ...(goal !== undefined ? { goal: Number(goal) } : {}),
    ...(paid ? { amount: 999, currency: 'USD', payment_id: 'test-payment', first: kind === 'user.paid_first' } : {}),
    ...(kind.startsWith('content.') ? { content: 'test-content' } : {}),
  };
}
