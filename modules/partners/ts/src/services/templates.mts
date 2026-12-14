// The landing templates and the asset sources of the product. A template names its blocks, the
// schema of its page document, its gate and the builder steps that it needs; it draws the blocks of
// one variant. An asset source gives the title, the text, the images and the clips of one content
// item. The product registers both in `register()` after `partnersProvider`, so no module holds a
// product word. The framework template `generic` is in `templates-generic.mts`.
import type { Db } from '@launchwrighthq/db';
import { token, type z } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import type { BuilderStep } from '../schema.mts';
import type { BuildContent, BuilderAssets } from './builder-ports.mts';

/** One image of a content item, such as a cover or a still. */
export interface AssetImage {
  id: string;
  url: string;
  /** What the product calls it, such as `cover`. */
  role?: string;
}

/** One clip of a content item, such as a trailer or a chapter. */
export interface AssetClip {
  id: string;
  url: string;
  durationS: number | null;
  /** The text tracks of the clip by locale. */
  captions?: Array<{ language: string; url: string }>;
}

/** What an asset source gives of one content item. */
export interface SubjectAssets {
  title: string;
  description: string | null;
  images: AssetImage[];
  clips: AssetClip[];
  /** Short product facts by name, such as a genre or a count line. */
  texts: Record<string, string>;
  /** The marks of the item, such as `adult`. A template with a gate takes only an item with that mark. */
  marks: string[];
}

/** The facts that an asset source reads. */
export interface AssetContext {
  db: Db;
  tenantId: string;
  /** The locale of the page, such as `en`. */
  locale: string;
}

/** The assets of one content target kind: the name is the name of that kind. */
export interface AssetSource {
  readonly name: string;
  /** The assets of an item, or null when the product has no such live item. */
  assets(ctx: AssetContext, key: string): Promise<SubjectAssets | null>;
  /** The parts of an item with their text by second, for the moments of the builder. Absent: the builder cannot take the kind. */
  builder?(ctx: { db: Db; tenantId: string }, key: string): Promise<BuilderAssets | null>;
}

/** One block of a page: its kind and what the app draws in it. */
export interface LandingBlock {
  kind: string;
  [field: string]: unknown;
}

/** One variant of a page document. A retired variant stays, so a placement never names a variant that is gone. */
export interface PageVariant {
  id: string;
  retired: boolean;
}

/** One file that a partner downloads with the creatives of a landing. */
export interface LandingCreative {
  /** The storage key of the file. */
  key: string;
  /** The size of the creative, such as `1080x1920`. */
  size: string;
  language?: string;
}

/** What a template draws one variant from. */
export interface TemplateRender<P> {
  page: P;
  variant: string;
  /** The locale that the page resolved. */
  locale: string;
  assets: SubjectAssets;
  /** True when the placement gives an offer: the template keeps a slot for it. */
  offer: boolean;
  /** The address of a file of the page document: a storage key, or an address as it is. */
  fileUrl(key: string): string;
}

export interface LandingTemplate<P = any> {
  readonly name: string;
  readonly label: string;
  /** The block kinds in page order. */
  readonly blocks: readonly string[];
  /** The schema of the page document that the builder writes. */
  readonly page: z.ZodType<P>;
  /** A gate that the page shows first, such as `adult`. The template takes only an item with that mark. */
  readonly gate?: string;
  /** The builder steps between the target and the publish that the template needs. */
  readonly steps: readonly BuilderStep[];
  /** The beats of a page, the renderer templates of a cut and the longest words: what the builder reads. */
  readonly beats?: number;
  readonly cut?: { still: string; loop?: string };
  readonly words?: { hook: number; title: number; line: number };
  /** The content target kinds that the template takes. Absent: every kind. */
  readonly subjects?: readonly string[];
  variants(page: P): PageVariant[];
  /** The locales that a variant holds words in. */
  locales(page: P, variant: string): string[];
  creatives(page: P): LandingCreative[];
  /** The page document of what a build published. Absent: the builder cannot publish on the template. */
  fromBuild?(content: BuildContent): P;
  render(input: TemplateRender<P>): LandingBlock[];
}

/** The landing templates: `generic` and the product's. */
export const LANDING_TEMPLATES = token<NamedRegistry<LandingTemplate>>('partners.landing-templates');
/** The asset sources: one per content target kind that a landing takes. */
export const ASSET_SOURCES = token<NamedRegistry<AssetSource>>('partners.asset-sources');

/** The locale of the page: the wanted one when a variant holds it, else its language, else the first locale of the variant. */
export function pageLocale(held: readonly string[], wanted: readonly string[]): string {
  for (const w of wanted) {
    if (held.includes(w)) return w;
    const language = w.split('-')[0] ?? w;
    const near = held.find((h) => h === language || h.split('-')[0] === language);
    if (near !== undefined) return near;
  }
  return held[0] ?? 'en';
}

/** True when the template takes the item: its kind is one of the template's and it has the mark of the gate. */
export function templateTakes(template: LandingTemplate, kind: string, assets: SubjectAssets): boolean {
  if (template.subjects !== undefined && !template.subjects.includes(kind)) return false;
  return template.gate === undefined || assets.marks.includes(template.gate);
}
