// The schema of `lab/<slug>/meta.json`. Python mirrors it in `services/models.py`.
import { z } from '@launchwrighthq/kernel';
import { ANSWER_KINDS } from './answer.mts';
import { REL_PATH_RE, slug, text, variantId } from './names.mts';

export { ISO_TIME_RE, slug as labSlug, REL_PATH_RE, SHA256_RE, SLUG_DATE_RE, SLUG_MAX, SLUG_RE } from './names.mts';

export const EXPERIMENT_TYPES = ['ui', 'data', 'model', 'review'] as const;
export type ExperimentType = (typeof EXPERIMENT_TYPES)[number];

export const STATUSES = ['open', 'picked', 'shipped', 'dropped'] as const;
export type Status = (typeof STATUSES)[number];

export const PLATFORMS = ['web', 'telegram', 'pwa'] as const;
export const SCORERS = ['exact', 'judge', 'script'] as const;

const variant = z.strictObject({
  id: variantId,
  name: text,
  /** Two lines at most: the idea, and what it borrows. */
  caption: z
    .string()
    .refine((value) => value.split('\n').length <= 2, 'a caption has two lines at most')
    .optional(),
});

const ask = z.strictObject({
  kind: z.enum(ANSWER_KINDS),
  question: text,
  labels: z.array(z.string().min(1).max(64)).min(1).optional(),
  blind: z.boolean().optional(),
});

const ui = z.strictObject({
  devices: z.array(z.string().min(1)).optional(),
  platforms: z.array(z.enum(PLATFORMS)).optional(),
  states: z.array(z.string().min(1)).optional(),
});

const chart = z.strictObject({ kind: z.enum(['bar', 'line']), x: z.string().min(1), y: z.string().min(1) });

const fields = z.strictObject({
  title: text,
  type: z.enum(EXPERIMENT_TYPES),
  status: z.enum(STATUSES),
  question: text,
  variants: z.array(variant).min(1).optional(),
  ask: ask.optional(),
  spec: z.string().regex(REL_PATH_RE).optional(),
  follows: slug.optional(),
  picked: z.array(variantId).min(1).optional(),
  note: z.string().optional(),
  ref: text.optional(),
  reason: text.optional(),
  abtest: text.optional(),
  ui: ui.optional(),
  scorer: z.enum(SCORERS).optional(),
  charts: z.array(chart).optional(),
  custom: z.strictObject({ page: z.string().regex(REL_PATH_RE), reason: text }).optional(),
  extend: z.strictObject({ reason: text, tab: text.optional() }).optional(),
});

type Fields = z.infer<typeof fields>;

/** The rules across fields, each as a path and a message. Python checks the same list. */
export function metaRuleFailures(meta: Fields): Array<{ path: string; message: string }> {
  const out: Array<{ path: string; message: string }> = [];
  const fail = (path: string, message: string): void => {
    out.push({ path, message });
  };
  if ((meta.status === 'picked' || meta.status === 'shipped') && !meta.picked) fail('picked', `status ${meta.status} needs picked`);
  if (meta.status === 'shipped' && !meta.ref) fail('ref', 'status shipped needs ref');
  if (meta.status === 'dropped' && !meta.reason) fail('reason', 'status dropped needs reason');
  if (!meta.variants && meta.type !== 'ui') fail('variants', `type ${meta.type} needs variants`);
  if (meta.type === 'review' && !meta.ask) fail('ask', 'type review needs ask');
  if (meta.type === 'model' && !meta.scorer) fail('scorer', 'type model needs scorer');
  if (meta.ask?.labels && meta.ask.kind !== 'label') fail('ask.labels', 'labels need ask kind label');
  const ids = (meta.variants ?? []).map((v) => v.id);
  const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (twice.length > 0) fail('variants', `variant id ${twice[0]} is listed twice`);
  const unknown = meta.variants ? (meta.picked ?? []).filter((id) => !ids.includes(id)) : [];
  if (unknown.length > 0) fail('picked', `picked names unknown variant ${unknown.join(', ')}`);
  return out;
}

export const labMeta = fields.superRefine((meta, ctx) => {
  for (const { path, message } of metaRuleFailures(meta)) ctx.addIssue({ code: 'custom', path: path.split('.'), message });
});
export type LabMeta = z.infer<typeof labMeta>;
