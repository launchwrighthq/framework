// `brand.json`: the brand of one tenant. It is a superset of the schema that
// `tenancy` had before this module: every file that passed there passes here and parses to the
// same value.
import { isAbsolute } from 'node:path';
import { z } from '@launchwrighthq/kernel';
import { pascal } from '@launchwrighthq/kernel/text';

/** The file name of a brand in its folder `<dir>/<slug>/`. */
export const BRAND_FILE = 'brand.json';

/** A brand slug: the tenant slug, the folder name and a URL segment. */
export const BRAND_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The master SVG files of a brand folder. `lw brand build` derives every other file from them. */
export const MASTER_FILES = ['logo-light.svg', 'logo-dark.svg', 'mark.svg', 'logo-square.svg'] as const;
export type MasterFile = (typeof MASTER_FILES)[number];

/** The Material 3 scheme variants. The `ui` token pipeline makes the light and dark roles from seed and variant. */
export const BRAND_VARIANTS = ['tonal-spot', 'content', 'fidelity', 'vibrant', 'expressive', 'neutral', 'monochrome', 'rainbow', 'fruit-salad'] as const;
export type BrandVariant = (typeof BRAND_VARIANTS)[number];

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'is not a colour such as "#1f6f5c"');

/** A file path relative to the brand folder. It cannot leave the folder. */
const asset = z
  .string()
  .min(1)
  .refine((p) => !isAbsolute(p) && !p.split(/[\\/]/).includes('..'), 'is not a relative path inside the brand folder');

/** A social link: a full `https:` or `tg:` URL, never an `@handle`. */
const link = z.string().refine((u) => /^(https:\/\/[^\s]+|tg:[^\s]+)$/.test(u), 'is not an https: or tg: URL');

export const brandSchema = z
  .object({
    /** The short brand name, for example in the wordmark and the app name. */
    name: z.string().min(1).max(64),
    /** The default page title. */
    title: z.string().min(1).max(120),
    colors: z
      .object({
        /** The one seed colour of the theme tokens. */
        seed: hex,
        variant: z.enum(BRAND_VARIANTS).default('tonal-spot'),
        /** The ground of the splash, the og card and the maskable icon edge. Default: a role of the seed. */
        background: hex.optional(),
      }),
    /** The legacy icon files of a brand folder. A brand with the masters of MASTER_FILES needs none. */
    icons: z
      .object({
        /** The master icon: SVG, or PNG of 512 px or more. */
        source: asset,
        favicon: asset.optional(),
        /** The maskable PWA icon, with the safe zone. */
        maskable: asset.optional(),
        /** The Apple touch icon, 180 px. */
        apple: asset.optional(),
      })
      .optional(),
    /** The web app manifest fields. */
    manifest: z
      .object({
        shortName: z.string().min(1).max(12).optional(),
        description: z.string().max(300).optional(),
        display: z.enum(['standalone', 'fullscreen', 'minimal-ui', 'browser']).default('standalone'),
        startUrl: z.string().startsWith('/').default('/'),
        backgroundColor: hex.optional(),
        themeColor: hex.optional(),
        orientation: z.enum(['any', 'natural', 'portrait', 'landscape']).optional(),
        categories: z.array(z.string().min(1)).optional(),
      })
      .default({ display: 'standalone', startUrl: '/' }),
    /** The SEO text. */
    seo: z.object({
      description: z.string().min(1).max(300),
      keywords: z.array(z.string().min(1)).default([]),
      /** The title of a page: `%s` is the page title, for example `%s | Acme`. */
      titleTemplate: z.string().includes('%s').optional(),
    }),
    /** The og defaults. Without `image` a page takes the derived `og-base.png`. */
    og: z
      .object({
        /** A hand-made og image (1200 x 630) of a page with no own image. */
        image: asset.optional(),
        alt: z.string().max(420).optional(),
      })
      .optional(),
    /** Short brand copy. Translated copy belongs in i18n, not here. */
    copy: z
      .object({
        /** One line, for the bot's about text and the og card. */
        tagline: z.string().min(1).max(120).optional(),
        /** The line under the mark on the pre-boot splash. Default: the title. */
        splashTitle: z.string().min(1).max(60).optional(),
      })
      .strict()
      .optional(),
    /** Social links by network name, for example `{ "telegram": "https://t.me/acme" }`. */
    social: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]*$/, 'is not a network name such as "telegram"'), link).optional(),
    /** The faces the brand uses. Each one sits in `fonts/` with its licence. */
    fonts: z
      .array(
        z
          .object({
            family: z.string().min(1),
            role: z.enum(['display', 'text', 'mono']),
            /** A TTF or OTF file. */
            file: asset,
            /** The licence text of the face. */
            licence: asset,
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

/** A brand after the schema (defaults applied). */
export type Brand = z.infer<typeof brandSchema>;
/** A `brand.json` as written. */
export type BrandInput = z.input<typeof brandSchema>;

/** The asset paths that a brand names, relative to its folder, with the key that names each. */
export function brandAssets(b: Brand): Array<[key: string, path: string]> {
  const out: Array<[string, string]> = [];
  if (b.icons) {
    out.push(['icons.source', b.icons.source]);
    for (const k of ['favicon', 'maskable', 'apple'] as const) {
      const p = b.icons[k];
      if (p) out.push([`icons.${k}`, p]);
    }
  }
  if (b.og?.image) out.push(['og.image', b.og.image]);
  for (const [i, f] of (b.fonts ?? []).entries()) {
    out.push([`fonts.${i}.file`, f.file], [`fonts.${i}.licence`, f.licence]);
  }
  return out;
}

/** The `ui` variant name of a brand variant: `tonal-spot` is `TonalSpot`. */
export function uiVariant(v: BrandVariant): string {
  return pascal(v);
}
