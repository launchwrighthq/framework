// The framework landing template `generic`: hero, offer, proof, questions and closing. Its page
// document holds per variant a hero and up to six beats, each with its cut files by language (`''`
// is the language of the item), and the words per locale. The title, the description and any
// missing picture come from the asset source of the content item.
import { z } from '@launchwrighthq/kernel';
import type { BuildContent } from './builder-ports.mts';
import type { AssetImage, LandingBlock, LandingTemplate, SubjectAssets, TemplateRender } from './templates.mts';

export const GENERIC_TEMPLATE = 'generic';
export const GENERIC_BEATS = 3;

const LOCALE = /^[a-z]{2}(-[A-Z]{2})?$/;
const line = (max: number) => z.string().trim().min(1).max(max);
const key = z.string().min(1).max(500);
const cut = z.object({ still: key.nullable().default(null), loop: key.nullable().default(null) });
/** The cut of one moment by language. */
const media = z.record(z.string().regex(/^$|^[a-z]{2}(-[A-Z]{2})?$/), cut);

const words = z.object({
  hook: z.tuple([line(80), line(80)]),
  beats: z.array(z.object({ title: line(60), line: line(160) })).max(6),
  faq: z
    .array(z.object({ q: line(120), a: line(400) }))
    .max(6)
    .default([]),
  closing: z.object({ title: line(60), line: line(160) }).nullable().default(null),
});

const variant = z.object({
  id: z.string().regex(/^[a-z]$/),
  /** `clip`: the hero plays its loop; `still`: it shows its still. */
  media: z.enum(['clip', 'still']).default('still'),
  hero: media,
  beats: z.array(media).max(6),
  words: z.record(z.string().regex(LOCALE), words).refine((w) => Object.keys(w).length > 0, { message: 'needs the words of one locale' }),
  retired: z.boolean().default(false),
});

/** The page document of `generic`. */
export const genericPage = z.object({
  variants: z
    .array(variant)
    .min(1)
    .max(8)
    .refine((vs) => new Set(vs.map((v) => v.id)).size === vs.length, { message: 'has two variants of one id' }),
  creatives: z
    .array(z.object({ key, size: z.string().regex(/^[0-9a-z-]{3,20}$/), language: z.string().regex(LOCALE).optional() }))
    .max(50)
    .default([]),
});
export type GenericPage = z.infer<typeof genericPage>;
type GenericVariant = GenericPage['variants'][number];
type Media = z.infer<typeof media>;
type Render = TemplateRender<GenericPage>;

/** The cut of a moment in the locale of the page, else in the language of the item. */
function cutIn(r: Render, m: Media | undefined): { still: string | null; loop: string | null } {
  const c = m?.[r.locale] ?? m?.[r.locale.split('-')[0] ?? ''] ?? m?.[''];
  if (c === undefined) return { still: null, loop: null };
  return { still: c.still === null ? null : r.fileUrl(c.still), loop: c.loop === null ? null : r.fileUrl(c.loop) };
}

/** The picture of a slot: its still, else the image of the item at `at`, else the first image. */
const picture = (r: Render, m: Media | undefined, images: readonly AssetImage[], at: number): string | null => cutIn(r, m).still ?? images[at]?.url ?? images[0]?.url ?? null;

function hero(r: Render, v: GenericVariant, a: SubjectAssets, hook: [string, string]): LandingBlock {
  const clip = v.media === 'clip' ? (cutIn(r, v.hero).loop ?? a.clips[0]?.url ?? null) : null;
  return { kind: 'hero', title: a.title, hook, description: a.description, image: picture(r, v.hero, a.images, 0), clip };
}

function proof(r: Render, v: GenericVariant, a: SubjectAssets, beats: ReadonlyArray<{ title: string; line: string }>): LandingBlock {
  const items = beats.map((b, i) => ({ title: b.title, line: b.line, image: picture(r, v.beats[i], a.images, i + 1), clip: cutIn(r, v.beats[i]).loop }));
  return { kind: 'proof', items, facts: { ...a.texts } };
}

/** The page document of a build: the hero and the beat moments in beat order, the same for each variant. */
export function genericFromBuild(content: BuildContent): GenericPage {
  const filesOf = (m: BuildContent['moments'][number]): Media => Object.fromEntries(Object.entries(m.files).map(([lang, f]) => [lang, { still: f.still, loop: f.loop }]));
  const heroMoment = content.moments.find((m) => m.role === 'hero');
  const beats = content.moments.filter((m) => m.role === 'beat').sort((x, y) => (x.beat ?? 0) - (y.beat ?? 0));
  return genericPage.parse({
    variants: content.variants.map((v) => ({
      id: v.id,
      media: v.media,
      hero: heroMoment === undefined ? {} : filesOf(heroMoment),
      beats: beats.map(filesOf),
      words: Object.fromEntries(Object.entries(v.words).map(([locale, w]) => [locale, { hook: w.hook, beats: w.beats }])),
    })),
  });
}

export const genericTemplate: LandingTemplate<GenericPage> = {
  name: GENERIC_TEMPLATE,
  label: 'Generic',
  blocks: ['hero', 'offer', 'proof', 'faq', 'closing'],
  page: genericPage,
  steps: ['moments', 'cuts', 'words', 'variants'],
  beats: GENERIC_BEATS,
  words: { hook: 80, title: 60, line: 160 },
  variants: (page) => page.variants.map((v) => ({ id: v.id, retired: v.retired })),
  locales: (page, id) => Object.keys(page.variants.find((v) => v.id === id)?.words ?? {}),
  creatives: (page) => page.creatives.map((c) => ({ key: c.key, size: c.size, ...(c.language !== undefined ? { language: c.language } : {}) })),
  fromBuild: genericFromBuild,
  render(r) {
    const v = r.page.variants.find((x) => x.id === r.variant);
    const w = v?.words[r.locale] ?? (v === undefined ? undefined : Object.values(v.words)[0]);
    if (v === undefined || w === undefined) return [];
    const a = r.assets;
    const blocks: LandingBlock[] = [hero(r, v, a, w.hook)];
    if (r.offer) blocks.push({ kind: 'offer' });
    if (w.beats.length > 0) blocks.push(proof(r, v, a, w.beats));
    if (w.faq.length > 0) blocks.push({ kind: 'faq', items: w.faq.map((f) => ({ q: f.q, a: f.a })) });
    const closing = w.closing ?? { title: a.title, line: a.description ?? w.hook[1] };
    blocks.push({ kind: 'closing', title: closing.title, line: closing.line, image: picture(r, v.hero, a.images, a.images.length - 1) });
    return blocks;
  },
};
