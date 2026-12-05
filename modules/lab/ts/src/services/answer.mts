// The answer of one person about one item. The browser posts `answerInput`, and the server stores
// `answerRecord` in `answers/<person>/<item>.json`. Python mirrors both in `services/models.py`.
import { z } from '@launchwrighthq/kernel';
import { SHA256_RE, ISO_TIME_RE, variantId } from './names.mts';

export const ANSWER_KINDS = ['choice', 'pair', 'label', 'rating'] as const;
export type AnswerKind = (typeof ANSWER_KINDS)[number];

/** A person name is one path segment of `answers/`. */
export const PERSON_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
/** An item is `main`, a case id or an item folder, and one file name of `answers/<person>/`. */
export const ITEM_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

const common = {
  item: z.string().regex(ITEM_RE),
  note: z.string().max(2000).optional(),
  person: z.string().regex(PERSON_RE),
};

const stored = {
  at: z.string().regex(ISO_TIME_RE),
  /** The sha256 of each file that the person saw, by repository path. */
  files: z.record(z.string().min(1), z.string().regex(SHA256_RE)),
};

/** One strict object per kind, so the value type follows the kind. */
function kinds<E extends z.ZodRawShape>(extra: E) {
  return [
    z.strictObject({ ...common, ...extra, kind: z.literal('choice'), value: variantId }),
    z.strictObject({ ...common, ...extra, kind: z.literal('pair'), value: z.enum(['a', 'b', 'tie']) }),
    z.strictObject({ ...common, ...extra, kind: z.literal('label'), value: z.string().min(1).max(64) }),
    z.strictObject({ ...common, ...extra, kind: z.literal('rating'), value: z.number().int().min(1).max(5) }),
  ] as const;
}

export const answerInput = z.discriminatedUnion('kind', kinds({}));
export type AnswerInput = z.infer<typeof answerInput>;

export const answerRecord = z.discriminatedUnion('kind', kinds(stored));
export type AnswerRecord = z.infer<typeof answerRecord>;
