# renderer

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `renderer` module draws images from templates: og images for link previews, Telegram photo
cards and share cards. A template has a zod schema and a `render` function. The module keeps each
image in `storage` under a content hash. It delivers an image over HTTP for crawlers and through a
queue job for notifications. It ships a library of og:image templates on the brand colours. Spec
sections 2.11.5 and 2.32 describe it.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/renderer` | `import { RENDERER, defineTemplate, rendererProvider, rendererRoutes } from '@launchwrighthq/renderer'` |

The module has no Python side.

## What it gives

| Export | What it does |
|---|---|
| `defineTemplate<P>({ id, version, size, schema, render, motion?, maxBytes?, background? })` | Checks and freezes a template. `render(props, ctx)` gives an element tree for satori or an SVG string. |
| `PRESETS` | `og` 1200x630, `telegramPhoto` 1280x720, `shareCard` 1600x1200. `size` takes a preset name. |
| `h(type, props, ...children)` | Builds an element in the object form of JSX. No React runtime is necessary. |
| `RENDERER` (`RendererService`) | `register`, `render`, `renderToStorage`, `open`, `url`, `resolve`, `telegramCard`, `saveFileId`, `enqueue`, `fonts`. |
| `rendererRoutes({ prefix })` | The route table of `GET /og/:template/:hash.:ext` (id `renderer.og`). |
| `renderJob`, `runRenderJob` | The queue job `renderer.render`. `runRenderJob` gives the storage key. |
| `FontRegistry`, `INK_SAMPLES`, `scriptOfLocale` | Fonts per script with fallbacks, and the ink check. |
| `FILE_ID_CACHE`, `CacheFileIdCache`, `MemoryFileIdCache` | Where Telegram `file_id`s of images are kept. |
| `RASTER`, `MOTION`, `PROCESS_RUNNER` | The engine drivers and the process runner of `ffmpeg`. |
| `rasterContract`, `motionContract` (`./testing`) | The contract suites. A project driver runs them too. |
| `OG_TEMPLATES`, `ogPage`, `ogArticle`, `ogQuote`, `ogProduct`, `ogPricing`, `ogProfile`, `ogEvent`, `ogStats` | The og:image template library (spec 2.32). |
| `ogBrandSchema`, `DEFAULT_BRAND`, `ogPalette`, `brandFontSpecs` | The brand of a card and its colours. |
| `kit`, `ogTemplate`, `ogImageSchema`, `cover`, `isRtl`, `baseProps` | The parts of the library, to build more templates on the same frame. |
| `OG_FONTS`, `OG_FONT_FAMILY` | The built-in font, Launchwright Sans. |
| `writeContactSheet`, `sampleProps` | The contact sheet of `lw renderer preview`. |

## Templates

`ctx` has `locale`, `width`, `height`, `fontFamily` (the CSS stack of the locale), `h`,
`measure(node, width)` (the size that satori lays the tree out at, with the fonts of the locale),
and `frame` (`{ index, count, t }`) in a motion render. The schema output is what `render` gets and
what the cache key hashes, so a default value of the schema is part of the hash.

- The id is lower case words joined by dots, for example `og.article`. It is a URL segment and a
  storage key segment.
- Change `version` when the drawing changes. A new version gives new hashes, new storage keys and
  new URLs, so no CDN purge is necessary.
- A raw SVG string must have the width and height of the template. Another size throws
  `renderer.size.mismatch`.
- An SVG image must be a `data:` URI. An `href` to a URL or to a file throws
  `renderer.svg.external_image`, because the rasterizer fetches nothing and must not read files.

## og:image templates

The library draws og:images on the brand colours, with no design work. Register it, then ask for a
URL:

```ts
import { OG_TEMPLATES, RENDERER } from '@launchwrighthq/renderer';

const renderer = app.get(RENDERER).register(...OG_TEMPLATES);
const url = await renderer.url('og.article', { brand, title: 'Release 2.0', author: { name: 'Maya' }, site: 'example.com' }, { locale: 'ar' });
```

| Template | Props besides `brand`, `theme`, `site` | Wide variant |
|---|---|---|
| `og.page` | `title`, `subtitle?`, `eyebrow?` | `og.page.wide` |
| `og.article` | `title`, `category?`, `author?` (`name`, `avatar?`), `date?`, `readingTime?`, `cover?` | `og.article.wide` |
| `og.product` | `name`, `price`, `compareAt?`, `description?`, `image?`, `rating?` (`value` 0 to 5, `label?`), `badge?` | `og.product.wide` |
| `og.profile` | `name`, `handle?`, `bio?`, `avatar?`, `verified?`, `stats?` (up to 3 `{ value, label }`) | none |
| `og.pricing` | `title?`, `plans` (1 to 4 `{ name, price, period?, features?, badge?, highlight? }`) | none |
| `og.event` | `title`, `date`, `time?`, `place?`, `month?` and `day?` (the calendar leaf), `cta?`, `cover?` | `og.event.wide` |
| `og.quote` | `quote`, `author` (`name`, `role?`, `avatar?`) | none |
| `og.stats` | `title?`, `subtitle?`, `stats` (1 to 4 `{ value, label, delta?, trend?, positive? }`) | `og.stats.wide` |

Each template is 1200x630. A `.wide` variant is 1600x900 with the same props. Every prop is text
that the caller formats in the locale: a date, a price and a number arrive as strings.

- `brand` is the `brand.json` of the tenant: `name`, `colors.seed`, `colors.variant` (`tonal-spot`
  or `TonalSpot`), `logo.light`, `logo.dark`, `logo.mark` (SVG text) and `fonts` (`{ family, path }`).
  Other keys are dropped, so they do not change the hash. Without a brand the cards use an indigo
  default. A logo with a DTD or an image outside itself, also inside an embedded SVG, is refused.
- `theme` is `light` (default) or `dark`. The colours are the Material 3 roles of the seed from
  `@launchwrighthq/ui`, which pass its WCAG contrast check: `surface` for the canvas,
  `surface-container` for cards, `primary` and `tertiary` for accents.
- Long text shrinks through a type scale, then clamps with an ellipsis. `ctx.measure` gives the
  height that satori lays the text out at, so the fit is exact in every script.
- An image (`cover`, `image`, `avatar`) is a base64 `data:` URI of a PNG, a JPEG or an SVG, with a
  focal point `focus: { x, y }` (0 to 1). The crop covers the box and keeps the focal point in it.
- For `ar`, `fa`, `he` and the other right-to-left languages the card is mirrored: the logo, the
  image panel, the rows and the text alignment. Satori orders a right-to-left line word by word, so
  the kit draws a colon between two digits as U+A789, and `9:30` stays in order. Start an RTL
  string with a word of its own script; a string that starts with Latin digits can come out in the
  wrong order.
- Brand fonts come first in the font stack. Register them with
  `renderer.fonts.register(...brandFontSpecs(brand))`.

`ogTemplate(id, shape, render, { wide })` and `kit(props, ctx)` build another template on the same
frame: the canvas with the brand glow, the logo slot, the footer, chips, icons, avatars and `fit`.

### Built-in font

Launchwright Sans (`ts/fonts/`, SIL OFL 1.1) is Noto Sans, Noto Sans Arabic UI and Noto Sans
Hebrew in one face, regular and bold: Latin, Cyrillic, Greek, Arabic (with Persian and Urdu) and
Hebrew. Boot registers it after `renderer.fonts` unless `renderer.builtinFont` is false. It has no
CJK, Thai or Indic glyph: add a font of that script to `renderer.fonts`. `ts/fonts/README.md` has
the build.

### `lw renderer preview`

```bash
lw renderer preview                                   # every template, config i18n.locales, light and dark
lw renderer preview --locales en,ar,ja --themes dark --brand brand/acme/brand.json
lw renderer preview --check fixtures/og/hashes.json   # exit 1 when an image changed
```

It renders each template with its sample props (`sampleProps`, text in `en`, `ru`, `ar`, `ja`,
`pt-BR`, `he` and `fa`; another locale takes the English text) and writes
`.lw/renderer-preview/<template>/<locale>.<theme>.png`, `index.html` (the contact sheet) and
`hashes.json`. It reads the fonts from config `renderer`. A character that the fonts of a locale
draw as tofu exits 1. `--write-hashes <file>` writes the hashes, and `--check <file>` compares them.

The module gate (`ts/tests/integration/services/og/preview.test.mts`) runs the command for `en`,
`ru`, `ar`, `ja` and `pt-BR` in both schemes, one test per locale, and compares the PNG hashes with
`fixtures/og/hashes.json`. After a wanted change of a drawing, bump `OG_VERSION` and run
`lw test modules/renderer/ts/tests/integration/services/og/preview.test.mts --update-golden`.

## Engines

| Step | Engine | Driver kind |
|---|---|---|
| Element tree to SVG | satori. Text becomes paths, so the SVG needs no font after this step. | none |
| SVG to PNG | `@resvg/resvg-js` on the libuv thread pool. An SVG with `<text>` draws in `@resvg/resvg-wasm` on a worker thread, which reads each font file once per process. The machine fonts are never loaded. | `raster`: `resvg`, `fake` |
| PNG to JPEG or WebP | sharp | none |
| A picture to a square avatar JPEG (`squareJpeg`) | sharp: 640 by 640 pixels, the centre kept, white under a transparent pixel | none |
| PNG frames to mp4, webm or gif | ffmpeg through a `ProcessRunner` | `motion`: `ffmpeg`, `fake` |

The `ffmpeg` driver pipes the frames into ffmpeg and reads the file that ffmpeg writes in a
temporary folder. It takes the runner from `PROCESS_RUNNER` when the container binds one, so a
test needs no ffmpeg. Format `svg` gives the SVG text without a raster step.

## Fonts and the ink check

`renderer.fonts` lists TTF or OTF files with the scripts that each draws. resvg draws nothing for
a WOFF or WOFF2 glyph and reports no error, so the registry refuses those files
(`renderer.font.format`). For a locale, the fonts of its script come first, then the Latin fonts,
then the rest. Satori takes a missing glyph from the next font of that list.

The ink check draws each character alone and compares its outline with the notdef box. A character
that draws the box, or draws nothing, is tofu. At boot the provider checks each font against the
sample of each script that it names (`INK_SAMPLES`, or `renderer.inkSamples`). Call
`renderer.fonts.assertInk(text, locale)` to check text before a render.

## Cache

The image hash is sha256 of the canonical JSON of the template id, the version, the props, the
locale and the format. The image goes to the key of `renderer.keys.image`, with `{module}` as the
template id and `{id}` as `<hash>.<ext>`. `renderToStorage` asks `cache` first (key
`renderer:image:<key>`), then `storage.head`, and renders only on a miss. Concurrent calls for one
image in one process share one render.

## Delivery

### HTTP for crawlers

`renderer.url(template, props, { locale, format })` checks the props, stores them under their hash
at `renderer.keys.props`, and gives `<baseUrl>/og/<template>/<hash>.<ext>`. The hash covers the
template id, the version, the locale and the props. With `renderer.signingKey` it is an
HMAC-SHA256. The route renders only props that `url()` stored, so a crawler cannot ask for other
props.

| Request | Response |
|---|---|
| A stored hash, `png`, `jpg`, `jpeg` or `webp` | 200 with `Cache-Control: public, max-age=31536000, immutable` and an `ETag` |
| `If-None-Match` with that `ETag` | 304 |
| An unknown template, an unknown hash, another extension, a bad file name | 404 `renderer.og.not_found` |
| A stored record that does not hash to the URL, or that is not JSON | 404 |
| Stored props that the schema of the template refuses now | 400 `renderer.og.props` |

Keep `renderer.routePrefix` equal to the `prefix` of `rendererRoutes`.

### Queue and Telegram

`renderer.enqueue(template, props, { locale, format, tenantId })` checks the props, dispatches
`renderer.render` and gives `{ jobId, key, hash }`. The key is known before the job runs. A job with
an unknown template or bad props goes to `dead` at once (`PermanentJobError`).

`renderer.telegramCard(template, props, { scope })` gives `{ hash, fileId }` when `FILE_ID_CACHE`
knows a `file_id` for the image and the scope (the bot). Otherwise it gives the stored image as
`{ hash, key, contentType, bytes }`. After the send, call `saveFileId(hash, scope, fileId)`. The
default cache keeps `renderer:file_id:<scope>:<hash>` in `cache` without expiry. Bind your own
`FileIdCache` in `FILE_ID_CACHE` to keep them in a table.

## Config keys

Config section `renderer`.

| Key | Default | Meaning |
|---|---|---|
| `defaultLocale` | `en` | The locale of a render that names none. |
| `baseUrl` | none | The origin of `url()`. Without it `url()` gives a path. |
| `routePrefix` | `/og` | The path prefix of the og route. |
| `signingKey` | none | The HMAC key of the props hash, 32 characters or more. Secret. |
| `storageDriver` | the `storage` default | The storage driver of images and props. |
| `keys.image` | `renderer/{module}/{id}` | The key template of images. It uses `{module}` and `{id}`. |
| `keys.props` | `renderer/{module}/props/{id}` | The key template of the props of `url()`. |
| `memoTtlMs` | `3600000` | How long `cache` keeps a hot key. |
| `cacheControl` | `public, max-age=31536000, immutable` | The header of the og route and of each stored image. |
| `quality.jpeg`, `quality.webp` | `86`, `85` | The encoder quality. |
| `background` | `#ffffff` | The colour under a transparent pixel of a JPEG. |
| `fonts` | `[]` | `{ family, path, scripts, weight, style }` per font, in registration order. |
| `builtinFont` | `true` | Boot registers Launchwright Sans after `fonts`. |
| `inkCheck` | `true` | Boot checks the ink sample of each script of each font. |
| `inkSamples.<script>` | `INK_SAMPLES` | A sample that replaces the built-in sample of a script. |
| `maxFrames` | `600` | The largest frame count of a motion render. |
| `raster.default`, `raster.drivers.resvg.maxDimension` | `resvg`, `4096` | The raster driver and the largest side of an SVG. |
| `raster.drivers.<name>` | `{}` | The config of each raster driver. |
| `motion.default`, `motion.drivers.ffmpeg.binary`, `.timeoutMs`, `.crf` | `ffmpeg`, `ffmpeg`, `120000`, `23` | The motion driver and the ffmpeg settings. |
| `motion.drivers.<name>` | `{}` | The config of each motion driver. |

A bad key fails `app.boot()` with `BootError` that names the key. A font file that is missing, a
WOFF file, or a font that draws tofu for a script it names fails with the key of that font, for
example `renderer.fonts.1.path`.

## Example

```ts
import { cacheProvider } from '@launchwrighthq/cache';
import { buildHonoApp, entries, httpProvider } from '@launchwrighthq/http';
import { createApp, z } from '@launchwrighthq/kernel';
import { defineTemplate, RENDERER, rendererProvider, rendererRoutes } from '@launchwrighthq/renderer';
import { storageProvider } from '@launchwrighthq/storage';

const article = defineTemplate({
  id: 'og.article',
  version: 2,
  size: 'og',
  schema: z.object({ title: z.string().min(1).max(90) }),
  render: (p, ctx) =>
    ctx.h('div', { style: { display: 'flex', width: '100%', height: '100%', padding: 64, background: '#0b1020', color: '#fff', fontSize: 64, fontFamily: ctx.fontFamily } }, p.title),
});

const app = createApp({
  providers: [storageProvider, cacheProvider, httpProvider, rendererProvider],
  config: {
    storage: { default: 's3', drivers: { s3: { bucket: 'media' } } },
    renderer: {
      baseUrl: 'https://example.com',
      fonts: [
        { family: 'Noto Sans', path: 'assets/fonts/NotoSans-Regular.ttf', scripts: ['latin', 'cyrillic', 'greek'] },
        { family: 'Noto Sans CJK SC', path: 'assets/fonts/NotoSansCJKsc-Regular.otf', scripts: ['cjk'] },
      ],
    },
  },
});
await app.boot();
const renderer = app.get(RENDERER).register(article);

// In a page head: the og:image URL. The first crawler request renders the image.
const ogImage = await renderer.url('og.article', { title: 'Release 2.0' }, { locale: 'en' });

// A notification card, rendered in the worker.
const { key } = await renderer.enqueue('og.article', { title: 'Release 2.0' }, { tenantId: 't1' });

entries.node(buildHonoApp(app, [rendererRoutes()]), 3000);
```

## Tests

```bash
pnpm --filter @launchwrighthq/renderer test
pnpm --filter @launchwrighthq/renderer typecheck
```

The `raster` contract runs on `resvg` and `fake`. The `motion` contract runs on `fake` and on
`ffmpeg` with a fake runner. The integration test runs the real `ffmpeg`, which `module.toml`
lists under `[testing] binaries`. `fixtures/fonts` holds a Noto Sans subset (OFL 1.1) with Latin and Cyrillic and no CJK, so
the tests find tofu, and a Noto Sans CJK JP subset with the characters of the `ja` samples for the
og gate.

## SVG safety

The rasterizer refuses an SVG with a `DOCTYPE` or `ENTITY` declaration (`renderer.svg.dtd`) and an SVG
with an image outside itself (`renderer.svg.external_image`). Embed each image as a `data:` URI. A
template that returns an SVG string must escape every prop it puts in the markup; a satori template
returns a node tree and is escaped by satori.

## Links

- Reference: [renderer](../../docs/site/reference/modules/renderer.md).
- Guide: [Rendering](../../docs/site/digging-deeper/rendering.md).
