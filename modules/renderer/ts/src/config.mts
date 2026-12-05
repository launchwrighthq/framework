import { z } from '@launchwrighthq/kernel';
import { TEMPLATE_PATTERN } from '@launchwrighthq/storage';

const keyTemplate = z
  .string()
  .regex(new RegExp(TEMPLATE_PATTERN))
  .refine((t) => t.split('/').includes('{module}') && t.split('/').includes('{id}'), {
    message: 'a renderer key template uses {module} (the template id) and {id} (the hash and the extension)',
  });

const manager = (fallback: string) =>
  z.strictObject({
    default: z.string().default(fallback),
    drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  });

const fontEntry = z.strictObject({
  family: z.string().min(1),
  /** A TTF or OTF file. A relative path starts at the working directory. */
  path: z.string().min(1),
  scripts: z.array(z.string().regex(/^[a-z][a-z0-9-]*$/)).min(1),
  weight: z.union([z.literal(100), z.literal(200), z.literal(300), z.literal(400), z.literal(500), z.literal(600), z.literal(700), z.literal(800), z.literal(900)]).default(400),
  style: z.enum(['normal', 'italic']).default('normal'),
});

/** Config section `renderer`. */
export const rendererConfig = z.strictObject({
  /** The locale of a render that names none. */
  defaultLocale: z.string().min(2).default('en'),
  /** The origin of `url()`, for example `https://example.com`. Without it `url()` gives a path. */
  baseUrl: z.url().optional(),
  /** The path prefix of the og route. It must match the prefix of the mounted route table. */
  routePrefix: z
    .string()
    .regex(/^\/[A-Za-z0-9._~-]+(\/[A-Za-z0-9._~-]+)*$/)
    .default('/og'),
  /** The HMAC key of the props hash in `url()`. Without it the hash is a plain SHA-256. Secret. */
  signingKey: z.string().min(32).optional(),
  /** The storage driver. Default: the default driver of `storage`. */
  storageDriver: z.string().optional(),
  keys: z
    .strictObject({
      /** Where rendered images go. `{module}` is the template id; `{id}` is `<hash>.<ext>`. */
      image: keyTemplate.default('renderer/{module}/{id}'),
      /** Where the props of `url()` go. `{id}` is `<hash>.json`. */
      props: keyTemplate.default('renderer/{module}/props/{id}'),
    })
    .prefault({}),
  /** How long `cache` keeps a hot key (a stored image, the props of a hash), in milliseconds. */
  memoTtlMs: z.number().int().positive().default(3_600_000),
  /** The `Cache-Control` header of the og route and of each stored image. */
  cacheControl: z.string().min(1).default('public, max-age=31536000, immutable'),
  quality: z
    .strictObject({
      jpeg: z.number().int().min(1).max(100).default(86),
      webp: z.number().int().min(1).max(100).default(85),
    })
    .prefault({}),
  /** The colour under a transparent pixel of a JPEG. */
  background: z.string().default('#ffffff'),
  /** The fonts, in registration order. */
  fonts: z.array(fontEntry).default([]),
  /**
   * Registers the built-in font of the og templates (Launchwright Sans: Latin, Cyrillic, Greek,
   * Arabic, Hebrew) after `fonts`. Boot does not ink-check it; the module tests do.
   */
  builtinFont: z.boolean().default(true),
  /** Boot draws the ink sample of each script of each font and fails on a missing glyph. */
  inkCheck: z.boolean().default(true),
  /** Ink samples by script. They replace the built-in samples. */
  inkSamples: z.record(z.string(), z.string().min(1)).default({}),
  /** The largest frame count of a motion render. */
  maxFrames: z.number().int().positive().default(600),
  raster: manager('resvg').prefault({}),
  motion: manager('ffmpeg').prefault({}),
});
export type RendererConfig = z.infer<typeof rendererConfig>;
