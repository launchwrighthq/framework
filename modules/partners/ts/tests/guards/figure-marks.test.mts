// Each money field in an answer of the partner console and of the partner API carries a mark of
// `figure-marks.mts`, so an answer leaves it out for a viewer who may not see it. A field without
// a mark stands in OPEN with the reason why every reader of its route may see it.
import { isEndpoint } from '@launchwrighthq/api';
import { dropMarked } from '@launchwrighthq/console';
import type { z } from '@launchwrighthq/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PARTNER_API } from '../../src/api/index.mts';
import { BOT_ENTRIES } from '../../src/api/services/entries-bots.mts';
import { BROADCAST_ENTRIES } from '../../src/api/services/entries-broadcasts.mts';
import { REALTIME_ENTRIES } from '../../src/api/services/entries-realtime.mts';
import { type ApiApp, apiApp } from '../support/partner-api.mts';

/** A field name of money, of payers or of a ratio over money. */
const MONEY = /(Minor|Bp)$|^(paying|paid|payers|payments|payback|revenue|earned|earnings|refund|refunded|ltv|cac|roi|roas|profit|shareBases)/;

/** `<answer>:<path>` patterns of money fields that every reader of the route may see. */
const OPEN: Array<{ field: RegExp; reason: string }> = [
  { field: /[.:](spendMinor|budgetMinor|cplMinor|spendPerPersonMinor)$/, reason: 'The spend that the partner typed in, and the spend per lead or per person of a funnel step.' },
  { field: /campaigns?[._:].*(\.spendDays\.|[.:])amountMinor$/, reason: 'The planned spend of a campaign, or of one of its days.' },
  { field: /campaigns[._](spend_)?preview:(days\.usdMinor|usdTotalMinor)$/, reason: 'The spend that the request itself names, in USD.' },
  { field: /:network\.\w+(Bp|Minor)$/, reason: 'The costs and rates of an ad network over its clicks and impressions.' },
  { field: /^(twin payments\.list|api payments_list):rows\.paidAt$/, reason: 'The date of a row on the route that needs payments.read and the payments switch itself.' },
  { field: /^(twin settlements\.|api payouts_)\w+:.*(Minor|Bp)$/, reason: 'The balance, the terms and the payouts of the partner on the routes that need a settlements leaf themselves.' },
];

type Def = { type: string; shape?: Record<string, z.ZodType>; element?: z.ZodType; innerType?: z.ZodType; valueType?: z.ZodType; options?: z.ZodType[] };
const defOf = (schema: z.ZodType): Def => schema._zod.def as unknown as Def;

/** The schemas inside a container or a wrapper. A scalar has none. */
const insideOf = (d: Def): z.ZodType[] => [d.element, d.innerType, d.valueType, ...(d.options ?? [])].filter((s) => s !== undefined);

/** The first schema under the optional and nullable wrappers. */
const unwrapped = (schema: z.ZodType): Def => {
  const def = defOf(schema);
  return def.innerType === undefined ? def : unwrapped(def.innerType);
};

/** True when a viewer who sees no class gets nothing of the value, so all that is inside goes too. */
const hidden = (schema: z.ZodType): boolean => dropMarked(schema, unwrapped(schema).type === 'array' ? [] : {}, () => false) === undefined;

/** The paths of the money fields of `schema` that no mark covers. */
function unmarked(schema: z.ZodType, path: string): string[] {
  if (hidden(schema)) return [];
  const def = defOf(schema);
  if (def.shape !== undefined) return Object.entries(def.shape).flatMap(([name, field]) => unmarked(field, `${path}.${name}`));
  const inside = insideOf(def);
  if (inside.length > 0) return inside.flatMap((s) => unmarked(s, path));
  return MONEY.test(path.split('.').at(-1) ?? '') ? [path] : [];
}

let t: ApiApp;
beforeAll(async () => {
  t = await apiApp();
});
afterAll(async () => {
  await t.close();
});

/** Every answer schema of the partner console routes and of the partner API, by name. */
function answers(): Array<[string, z.ZodType]> {
  const prefix = 'console.partner.';
  const twins = t.routes.flatMap((r): Array<[string, z.ZodType]> => {
    const id = r.id ?? '';
    const own = id.startsWith(prefix) && !id.startsWith(`${prefix}operator.`);
    return own && isEndpoint(r.handler) && r.handler.def.output !== undefined ? [[`twin ${id.slice(prefix.length)}`, r.handler.def.output]] : [];
  });
  const entries = new Set([...t.app.get(PARTNER_API).entries, ...BOT_ENTRIES, ...BROADCAST_ENTRIES, ...REALTIME_ENTRIES]);
  return [...twins, ...[...entries].flatMap((e): Array<[string, z.ZodType]> => (e.output === undefined ? [] : [[`api ${e.tool}`, e.output]]))];
}

describe('the money fields of the partner answers', () => {
  it('carry a mark or stand in the list of open fields', () => {
    const all = answers();
    expect(all.filter(([name]) => name === 'twin overview.get' || name === 'api links_list')).toHaveLength(2);
    const found = [...new Set(all.flatMap(([name, schema]) => unmarked(schema, `${name}:`).map((p) => p.replace(':.', ':'))))];
    expect(found.filter((f) => !OPEN.some((o) => o.field.test(f)))).toEqual([]);
    expect(OPEN.filter((o) => !found.some((f) => o.field.test(f))).map((o) => String(o.field))).toEqual([]);
  });
});
