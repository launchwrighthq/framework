// The draft of the link dialog: what the fields hold, the body that a save sends, and what keeps Save off.
import { checkJson } from '@launchwrighthq/console/react';
import type { LinkView } from '../../http/links.mts';
import { CUSTOM_LINK_PARAMS_MAX, DEFAULT_LINK_PARAMS, paramFaults, type ParamFault, tooManyParams } from '../../services/links-params.mts';
import { checkValues, fieldsOfSchema, type ObjectSchema } from './schema-fields.mts';

/** The answer of `GET /links/options`. */
export interface LinkOptions {
  targets: Array<{ name: string; label: string; position: { label: string; max: number } | null }>;
  /** `fields` is the JSON schema of the fields of the offer. */
  offers: Array<{ name: string; label: string; needsTarget: boolean; fields: ObjectSchema }>;
  counters: Array<{ name: string; label: string }>;
  params: string[];
}

export type LinkParamRow = LinkView['params'][number];
export type GoalPrompt = NonNullable<LinkView['goalPrompt']>;

/** The offer that the dialog writes. `json` is the text of the fields of an offer that no typed field can hold. */
export type OfferDraft = Omit<NonNullable<LinkView['offer']>, 'taken'> & { json?: string };

export interface LinkDraft {
  name: string;
  kind: LinkView['kind'];
  /** An empty `key` means that no item is picked yet. */
  target: LinkView['target'];
  offer: OfferDraft | null;
  goalPrompt: LinkView['goalPrompt'];
  params: LinkParamRow[];
}

export const draftOf = (link: LinkView | undefined): LinkDraft => ({
  name: link?.name ?? '',
  kind: link?.kind ?? 'direct',
  target: link?.target ?? null,
  offer: link === undefined || link.offer === null ? null : { kind: link.offer.kind, fields: link.offer.fields, limit: link.offer.limit },
  goalPrompt: link?.goalPrompt ?? null,
  params: link?.params ?? [...DEFAULT_LINK_PARAMS],
});

/** The body of a link write. A landing link opens its landing, so it has no target. */
export const linkBody = (d: LinkDraft): Record<string, unknown> => ({
  ...d,
  target: d.kind === 'landing' ? null : d.target,
  offer: d.offer === null ? null : { kind: d.offer.kind, fields: d.offer.fields, limit: d.offer.limit },
});

const isWhole = (n: number, min: number, max: number): boolean => Number.isInteger(n) && n >= min && n <= max;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The fields that a JSON text holds, or null for a text that is no JSON object. */
export function objectOfJson(text: string): Record<string, unknown> | null {
  const check = checkJson(text);
  return check.ok && isObject(check.value) ? check.value : null;
}

function targetProblem(d: LinkDraft, options: LinkOptions): string | null {
  if (d.target === null || d.kind === 'landing') return null;
  const { kind, key, position } = d.target;
  if (key === '') return 'Pick what the link opens.';
  const place = options.targets.find((t) => t.name === kind)?.position;
  return position === undefined || place == null || isWhole(position, 0, place.max) ? null : `The ${place.label.toLowerCase()} is a whole number from 0 to ${place.max}.`;
}

function offerProblem(d: LinkDraft, options: LinkOptions): string | null {
  const offer = d.offer;
  const option = options.offers.find((o) => o.name === offer?.kind);
  if (offer === null || option === undefined) return null;
  if (option.needsTarget && (d.target === null || d.kind === 'landing')) return 'This offer needs a link that opens an item.';
  if (offer.limit !== null && !isWhole(offer.limit, 1, Number.MAX_SAFE_INTEGER)) return 'The limit of the offer is a whole number.';
  if (offer.json !== undefined && objectOfJson(offer.json) === null) return 'The offer fields are not a JSON object.';
  if (fieldsOfSchema(option.fields) === null) return null;
  const { errors, missing } = checkValues(option.fields, offer.fields);
  return missing ? 'Fill in the fields of the offer.' : Object.keys(errors).length > 0 ? 'Correct the fields of the offer.' : null;
}

function promptProblem(p: GoalPrompt | null): string | null {
  if (p === null) return null;
  if (!isWhole(p.perDay, 1, 24)) return 'The goal prompt shows 1 to 24 times per day.';
  if (!isWhole(p.rank, 0, 99)) return 'The rank of the goal prompt is 0 to 99.';
  return p.gate === null || isWhole(p.gate.atLeast, 1, 100_000) ? null : 'The threshold of the goal prompt is 1 to 100,000.';
}

/** What is still missing or wrong in the draft, or null when the link can be saved. A bot link has a name alone. */
export function linkProblem(d: LinkDraft, options: LinkOptions, opts: { nameOnly: boolean }): string | null {
  if (d.name.trim() === '') return 'Give the link a name.';
  if (opts.nameOnly) return null;
  const problem = targetProblem(d, options) ?? offerProblem(d, options) ?? promptProblem(d.goalPrompt);
  if (problem !== null) return problem;
  if (paramFaults(d.params).some((f) => f !== null)) return 'Correct the parameters.';
  return tooManyParams(d.params) ? `A link has ${CUSTOM_LINK_PARAMS_MAX} parameters of your own at most.` : null;
}

/** The text of a parameter fault, for its row. */
export function faultText({ code, param }: ParamFault): string {
  if (code === 'param_name') return param === '' ? 'Name the parameter, or remove it.' : 'A name has 1 to 32 letters, digits or _, with no _ at the start and no __.';
  if (code === 'param_reserved') return `The link reads ${param} itself. Take another name.`;
  if (code === 'param_source_ours') return `${param} is a parameter of its own, so no other one reads from it.`;
  if (code === 'param_source_custom') return 'Only a parameter of the list, such as click_id or sub1, can read another name.';
  return `Another parameter reads ${param} already.`;
}
