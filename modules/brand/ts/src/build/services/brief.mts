// The brand brief of the `lw-brand` skill, as data. The agent writes it
// to `docs/brand/<slug>.brief.json`; `lw brand new --brief` and `lw brand book --brief` read it.
import { readFile } from 'node:fs/promises';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { BRAND_VARIANTS, type BrandInput } from '../../services/brand-json.mts';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'is not a colour such as "#1f6f5c"');
const line = z.string().min(1);

export const briefSchema = z
  .object({
    /** Step 1: what the product does, in one or two sentences. */
    product: line,
    /** Who it is for, and the moment they use it. */
    audience: line,
    /** Names of the products a user compares it with. */
    competitors: z.array(line).default([]),
    /** Words the brand must mean to a user. */
    mustMean: z.array(line).min(1),
    /** Words the brand must never mean. */
    mustNotMean: z.array(line).default([]),
    /** Step 2: the name, and whether it is still open (then the name check runs). */
    name: z.string().min(1).max(64),
    nameOpen: z.boolean().default(false),
    title: z.string().min(1).max(120).optional(),
    /** One sentence: for whom, what, and the one difference from the competitors. */
    positioning: line,
    voice: z.object({
      traits: z.array(z.object({ trait: line, means: line, notThat: line })).min(1).max(5),
      weSay: z.array(line).default([]),
      weAvoid: z.array(line).default([]),
    }),
    /** Step 3: the seed and variant of the palette. */
    palette: z.object({ seed: hex, variant: z.enum(BRAND_VARIANTS).default('tonal-spot'), background: hex.optional() }),
    /** The type pairing, by family name. */
    type: z.object({ display: line, text: line, why: line.optional() }),
    /** Step 4: the logo direction that was chosen, in words. */
    logo: z.object({ direction: line, why: line.optional() }).optional(),
    copy: z.object({ tagline: z.string().min(1).max(120).optional(), splashTitle: z.string().min(1).max(60).optional() }).optional(),
    seo: z.object({ description: z.string().min(1).max(300), keywords: z.array(line).default([]) }),
    social: z.record(z.string(), z.string()).optional(),
  })
  .strict();
export type Brief = z.infer<typeof briefSchema>;

/** Reads and checks a brief. Throws LaunchwrightError `brand.brief` that names the key. */
export async function readBrief(file: string): Promise<Brief> {
  let json: unknown;
  try {
    json = JSON.parse(await readFile(file, 'utf8'));
  } catch (cause) {
    throw new LaunchwrightError('brand.brief', `cannot read the brief ${file} as JSON`, { cause, context: { file } });
  }
  const parsed = briefSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const key = issue?.path.map(String).join('.') ?? '';
    throw new LaunchwrightError('brand.brief', `${file}: key "${key}" ${issue?.message ?? 'is invalid'}`, { cause: parsed.error, context: { file, key } });
  }
  return parsed.data;
}

/** The `brand.json` fields that a brief decides. */
export function brandFromBrief(brief: Brief): Omit<BrandInput, 'fonts'> {
  return {
    name: brief.name,
    title: brief.title ?? brief.name,
    colors: { seed: brief.palette.seed.toLowerCase(), variant: brief.palette.variant, ...(brief.palette.background ? { background: brief.palette.background.toLowerCase() } : {}) },
    seo: { description: brief.seo.description, keywords: brief.seo.keywords },
    ...(brief.copy ? { copy: brief.copy } : {}),
    ...(brief.social ? { social: brief.social } : {}),
  };
}
