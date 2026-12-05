---
title: Rendering
sources:
  - modules/renderer/README.md
  - modules/renderer/module.toml
  - modules/renderer/ts/src/config.mts
  - modules/renderer/ts/src/index.mts
  - modules/renderer/ts/src/provider.mts
  - modules/renderer/ts/src/routes.mts
  - modules/renderer/ts/src/http/og.mts
  - modules/renderer/ts/src/jobs/render.job.mts
  - modules/renderer/ts/src/commands/renderer.command.mts
  - modules/renderer/ts/src/services/renderer.mts
  - modules/renderer/ts/src/services/template.mts
  - modules/renderer/ts/src/services/fonts.mts
  - modules/renderer/ts/src/services/engines.mts
  - modules/renderer/ts/src/drivers/raster/fake.mts
  - modules/renderer/ts/src/testing/index.mts
  - modules/renderer/ts/tests/support/renderer.mts
synced:
  commit: 0013d0052
  hash: sha256:1fbdc123b0cd396efbee2c130c3ec924974aef6e34cbf47c5b45b79d323a78ae
---

# Rendering

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
- [Templates](#templates)
  - [Defining a Template](#defining-a-template)
  - [The og:image Library](#the-og-image-library)
- [Rendering an Image](#rendering-an-image)
  - [The Cache](#the-cache)
- [Delivering Images](#delivering-images)
  - [Over HTTP for Crawlers](#over-http-for-crawlers)
  - [From a Queue Job](#from-a-queue-job)
  - [Telegram Cards](#telegram-cards)
- [Fonts](#fonts)
- [Previewing Templates](#previewing-templates)
- [Engines and Drivers](#engines-and-drivers)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `renderer` module draws images from templates: link previews, Telegram photo cards and share
cards. A template has a schema for its props and a `render` function. The module keeps each image in
`storage` under a hash of its inputs, so an image is drawn once. It serves images over HTTP for
crawlers and draws them in a queue job for notifications. This page gives each episode of the
`podcasts` project a share image. The module is TypeScript only.

## Adding the Module {#adding-the-module}

```bash
lw add renderer
```

The module requires `kernel`, `storage`, `cache`, `queue`, `http` and `ui`. The `lw add` command adds
them. The module has no env keys.

## Configuration {#configuration}

The config section is `renderer`. The `podcasts` project serves images from its own origin and
signs the props hashes:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    // ...
    renderer: {
      baseUrl: 'https://podcasts.example',
      signingKey: process.env['RENDERER_SIGNING_KEY'],
    },
  },
});
```

| Key | Default | What it does |
|---|---|---|
| `defaultLocale` | `en` | The locale of a render that names none. |
| `baseUrl` | none | The origin of `url()`. Without it, `url()` gives a path. |
| `routePrefix` | `/og` | The path prefix of the image route. |
| `signingKey` | none | The HMAC key of the props hash, 32 characters or more. A secret. |
| `storageDriver` | the `storage` default | The storage driver for images and props. |
| `keys.image` | `renderer/{module}/{id}` | The storage key of an image. `{module}` is the template id. |
| `keys.props` | `renderer/{module}/props/{id}` | The storage key of the props of `url()`. |
| `cacheControl` | `public, max-age=31536000, immutable` | The header of the image route and of each stored image. |
| `quality.jpeg`, `quality.webp` | `86`, `85` | The encoder quality. |
| `fonts` | `[]` | One entry per font: `family`, `path`, `scripts`, `weight`, `style`. |
| `builtinFont` | `true` | Boot registers the built-in font Launchwright Sans after `fonts`. |
| `inkCheck` | `true` | Boot checks that each font draws the sample of each script it names. |
| `maxFrames` | `600` | The largest frame count of a motion render. |
| `raster.default`, `motion.default` | `resvg`, `ffmpeg` | The engine drivers. |

A bad key fails `app.boot()` with a `BootError` that names the key. A font file that is missing, a
WOFF file, or a font that draws a missing glyph for a script it names fails with the key of that
font, for example `renderer.fonts.1.path`.

## Templates {#templates}

### Defining a Template {#defining-a-template}

`defineTemplate` checks a template and freezes it. The `podcasts` episode card has one prop, the
title:

```ts
import { z } from '@launchwrighthq/kernel';
import { defineTemplate, RENDERER } from '@launchwrighthq/renderer';

export const episodeCard = defineTemplate({
  id: 'podcasts.episode',
  version: 1,
  size: 'og',
  schema: z.object({ title: z.string().min(1).max(90) }),
  render: (props, ctx) =>
    ctx.h(
      'div',
      { style: { display: 'flex', width: '100%', height: '100%', padding: 64, background: '#0b1020', color: '#fff', fontSize: 64, fontFamily: ctx.fontFamily } },
      props.title,
    ),
});

app.get(RENDERER).register(episodeCard);
```

The id is lower case words joined by dots, at most 64 characters. `size` is a preset or
`{ width, height }`. The presets are `og` (1200 by 630), `telegramPhoto` (1280 by 720) and
`shareCard` (1600 by 1200). `render` returns an element tree for satori, or an SVG string. The
context `ctx` has `locale`, `width`, `height`, `fontFamily`, `h` and `measure(node, width)`.

Two more options limit or extend a template. `maxBytes` caps the size of the output: a larger image
throws `renderer.output.too_large`. `motion: { fps, frames }` makes the template a video: `render`
runs once for each frame and reads `ctx.frame` (`{ index, count, t }`), and the format may then be
`mp4`, `webm` or `gif`. `fps` and `frames` must be positive integers, and `frames` above
`renderer.maxFrames` throws `renderer.motion.frames`. `background` is a CSS color under the image. A JPEG has no transparency, so it gets white when you set none.

The output of the schema is what `render` receives and what the hash covers. A default value of the
schema is part of the hash. Change `version` when the drawing changes. A new version gives new
hashes, storage keys and URLs, so a CDN needs no purge.

An SVG string must have the width and height of the template, or `renderer.size.mismatch` is thrown.
An image inside an SVG must be a `data:` URI. A link to a URL or a file throws
`renderer.svg.external_image`.

### The og:image Library {#the-og-image-library}

The module ships eight og:image templates on the brand colors: `og.page`, `og.article`, `og.product`,
`og.profile`, `og.pricing`, `og.event`, `og.quote` and `og.stats`. Register all of them with
`OG_TEMPLATES`:

```ts
import { OG_TEMPLATES, RENDERER } from '@launchwrighthq/renderer';

const renderer = app.get(RENDERER).register(...OG_TEMPLATES);
const url = await renderer.url(
  'og.article',
  { brand, title: 'The Daily Build #42', author: { name: 'Maya' }, site: 'podcasts.example' },
  { locale: 'es' },
);
```

Each template is 1200 by 630. Five of them have a `.wide` variant of 1600 by 900 with the same props:
`og.page.wide`, `og.article.wide`, `og.product.wide`, `og.event.wide` and `og.stats.wide`. Every prop is text that you
format in the locale of the card. A date, a price and a number arrive as strings.

`brand` is the `brand.json` of the tenant (see [Brand](brand.md)). Without a brand, the cards use an
indigo default. `theme` is `light` or `dark`. A right-to-left locale mirrors the card. The
[SEO](seo.md) page shows how a route group chooses one of these templates for its `og:image` tags.

## Rendering an Image {#rendering-an-image}

`render` returns the bytes, and does not touch storage:

```ts
const out = await renderer.render('podcasts.episode', { title: 'The Daily Build #42' });
// out.bytes, out.contentType, out.format, out.hash, out.template, out.version
```

`renderToStorage` renders only when the image is not stored yet, and returns the storage key.
`open` returns the stored image with its body. The format is `png` by default. `jpeg` and `webp` come
from sharp, and `svg` returns the SVG text with no raster step. A format `mp4`, `webm` or `gif`
needs a template with a `motion` setting.

Every call checks the props first. An unknown template throws `renderer.template.unknown`. Bad props
throw `renderer.props.invalid` with the path of each issue. A template that throws is wrapped in
`renderer.template.failed`. An output above `maxBytes` throws `renderer.output.too_large`.

### The Cache {#the-cache}

The image hash is a SHA-256 of the template id, its version, the props, the locale and the format.
`renderToStorage` asks the `cache` module first, then `storage.head`, and renders only on a miss.
Calls for one image in one process share one render. Each locale and each format has its own key.

## Delivering Images {#delivering-images}

### Over HTTP for Crawlers {#over-http-for-crawlers}

`renderer.url(template, props, { locale, format })` checks the props, stores them under their hash,
and returns `<baseUrl>/og/<template>/<hash>.<ext>`. Mount the route table beside your own:

```ts
import { rendererRoutes } from '@launchwrighthq/renderer';

entries.node(buildHonoApp(app, [rendererRoutes()]), 3000);
```

The route renders only props that `url()` stored, so a crawler cannot ask for other props. With
`signingKey` the hash is an HMAC-SHA256.

| Request | Response |
|---|---|
| A stored hash with `png`, `jpg`, `jpeg` or `webp` | 200 with `Cache-Control: public, max-age=31536000, immutable` and an `ETag` |
| `If-None-Match` with that `ETag` | 304 |
| An unknown template, an unknown hash, another extension or a bad file name | 404 `renderer.og.not_found` |
| Stored props that the schema refuses now | 400 `renderer.og.props` |

Keep `renderer.routePrefix` equal to the `prefix` option of `rendererRoutes`.

### From a Queue Job {#from-a-queue-job}

A notification card is drawn in the worker, not in the request:

```ts
const { jobId, key, hash } = await renderer.enqueue('podcasts.episode', { title: 'The Daily Build #42' }, { tenantId: 't1' });
```

`enqueue` checks the props, dispatches the job `renderer.render` and returns the key before the job
runs. A job with an unknown template or bad props goes to `dead` at once. See [Queues](queues.md)
for the worker.

### Telegram Cards {#telegram-cards}

`renderer.telegramCard(template, props, { scope })` returns `{ hash, fileId }` when Telegram already
holds the image for that bot. Otherwise it returns the stored image as
`{ hash, key, contentType, bytes }`. After you send the photo, call
`renderer.saveFileId(hash, scope, fileId)`. The next send uses the `file_id` and uploads nothing.
`sendCard(sender, api, renderer, chatId, { template, props })` of [Telegram](telegram.md) does
both steps.

## Fonts {#fonts}

`renderer.fonts` lists TTF or OTF files with the scripts that each draws. The registry refuses
WOFF and WOFF2 with `renderer.font.format`, because the rasterizer draws nothing for those glyphs and
reports no error. For a locale, the fonts of its script come first, then the Latin fonts, then the
rest.

```ts
renderer: {
  fonts: [{ family: 'Noto Sans CJK SC', path: 'assets/fonts/NotoSansCJKsc-Regular.otf', scripts: ['cjk'] }],
},
```

The built-in font Launchwright Sans covers Latin, Cyrillic, Greek, Arabic and Hebrew. It has no CJK,
Thai or Indic glyph, so add a font for those scripts. The ink check draws each sample character alone
and fails when it gets the empty box. Call `renderer.fonts.assertInk(text, locale)` to check text before
a render.

## Previewing Templates {#previewing-templates}

```bash
lw renderer preview --locales en,es,de --themes dark
```

The command renders each og template with its sample props and writes
`.lw/renderer-preview/<template>/<locale>.<theme>.png`, an `index.html` contact sheet and
`hashes.json`. A character that the fonts draw as a missing glyph makes it exit 1.
`--write-hashes <file>` saves the hashes, and `--check <file>` exits 1 when an image changed. Use
the check in CI to find a drawing that changed by accident.

## Engines and Drivers {#engines-and-drivers}

| Step | Engine | Driver kind |
|---|---|---|
| Element tree to SVG | satori | none |
| SVG to PNG | `@resvg/resvg-js`, and `@resvg/resvg-wasm` for an SVG with `<text>` | `raster`: `resvg`, `fake` |
| PNG to JPEG or WebP | sharp | none |
| PNG frames to mp4, webm or gif | ffmpeg | `motion`: `ffmpeg`, `fake` |

Pick a driver in `raster.default` or `motion.default`. The `ffmpeg` driver takes its binary from
`motion.drivers.ffmpeg.binary` and stops after `timeoutMs`.

The `resvg` driver checks the size and the images of the SVG on the calling thread. An SVG
without a `<text>` element, which is every satori SVG, then draws with `renderAsync` on the libuv
thread pool and with no font file. An SVG template with `<text>` draws in `@resvg/resvg-wasm` on
one worker thread. The worker reads each font file once and keeps its bytes for the life of the
process. A large render therefore never blocks the other requests of the process, such as
`GET /health`, and no render reads a font file twice.

## Testing {#testing}

Use the `fake` raster driver and the `fake` storage driver. The fake raster driver reads the size of
the SVG, gives a white PNG of that size and records each call. `@launchwrighthq/renderer/testing`
exports it with `FakeMotionDriver` and `MemoryFileIdCache`.

```ts
import { cacheProvider } from '@launchwrighthq/cache';
import { httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp } from '@launchwrighthq/kernel';
import { RASTER, RENDERER, rendererProvider } from '@launchwrighthq/renderer';
import { type FakeRasterDriver } from '@launchwrighthq/renderer/testing';
import { storageProvider } from '@launchwrighthq/storage';
import { afterEach, describe, expect, it } from 'vitest';
import { episodeCard } from '../src/episode-card.mts';

const open: App[] = [];

afterEach(async () => {
  for (const app of open.splice(0)) await app.shutdown();
});

describe('the episode card', () => {
  it('renders an image once for equal props', async () => {
    const app = createApp({
      providers: [storageProvider, cacheProvider, httpProvider, fixedSizingProvider, rendererProvider],
      config: { storage: { default: 'fake' }, renderer: { raster: { default: 'fake' } } },
    });
    open.push(app);
    await app.boot();
    const renderer = app.get(RENDERER).register(episodeCard);

    const first = await renderer.renderToStorage('podcasts.episode', { title: 'The Daily Build #42' });
    const second = await renderer.renderToStorage('podcasts.episode', { title: 'The Daily Build #42' });

    expect(second.key).toBe(first.key);
    expect((app.get(RASTER).driver() as FakeRasterDriver).calls).toHaveLength(1);
  });
});
```

The built-in font is registered without the ink check, so the test needs no font file. The
suites `rasterContract` and `motionContract` run on every driver. A project driver runs them too.
The integration tests of the module run the real `ffmpeg`.

## Reference {#reference}

- [Module renderer](../reference/modules/renderer.md): every config key, export and command.
- [Driver kind raster](../reference/drivers/renderer-raster.md): the SVG to PNG contract.
- [Driver kind motion](../reference/drivers/renderer-motion.md): the frames to video contract.
- [SEO](seo.md): `og:image` tags from these templates.
- [Brand](brand.md): the `brand.json` that colors the library templates.
- [Telegram](telegram.md): photo cards of a bot.
