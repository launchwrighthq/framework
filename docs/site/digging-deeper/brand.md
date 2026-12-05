---
title: Brand
sources:
  - modules/brand/README.md
  - modules/brand/module.toml
  - modules/brand/ts/src/config.mts
  - modules/brand/ts/src/index.mts
  - modules/brand/ts/src/tokens.mts
  - modules/brand/ts/src/provider.mts
  - modules/brand/ts/src/commands/brand.command.mts
  - modules/brand/ts/src/services/brand-json.mts
  - modules/brand/ts/src/services/loader.mts
synced:
  commit: 19f20591c
  hash: sha256:2f5f1ff68db2d63ba2ffe78e8d6001c88043d29b0fd19dbde0cf984e70c09f02
---

# Brand

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
- [The Brand Folder](#the-brand-folder)
  - [Creating a Brand](#creating-a-brand)
  - [The brand.json File](#the-brand-json-file)
- [Building Derived Files](#building-derived-files)
  - [Checking the Build](#checking-the-build)
- [Loading a Brand in Code](#loading-a-brand-in-code)
- [The Brand Book](#the-brand-book)
- [Reference](#reference)

## Introduction {#introduction}

The `brand` module holds the brand of each tenant and derives every brand asset from it. A person
edits a few master files: a `brand.json` file and four SVG logos. Every other file is derived: the
favicons, the app icons, the web manifest, the splash styles, the og base card, the email header and
the Telegram bot pictures. `lw brand build` is the only writer of those files, and `lw brand check`
fails when one differs by a single byte. This page gives the `podcasts` project a brand from one seed
color. The module has no Python side and no drivers.

## Adding the Module {#adding-the-module}

```bash
lw add brand
```

The module requires `kernel`. The submodule `build` is on by default and needs `ui` and `client`. It
uses resvg and harfbuzz, so it runs in Node at build time only. Import `@launchwrighthq/brand/build`
in build code, and `@launchwrighthq/brand` in a server.

## Configuration {#configuration}

The config section is `brand`. Each path is relative to the project root. The `podcasts` project
keeps the defaults and sets the public path of its web files:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    // ...
    brand: { dir: 'brand', publicPath: '/' },
  },
});
```

| Key | Default | What it does |
|---|---|---|
| `dir` | `brand` | The master folders `<dir>/<slug>/`. |
| `default` | the only brand | The brand that writes an output folder without `{slug}`. With two or more brands, such a folder needs it. |
| `publicPath` | `/` | The URL path of the `web` folder, for the icon URLs of the manifest. |
| `outputs.web` | `{app:client}/public` | Favicons, icons, the manifest and the runtime `brand.json`. |
| `outputs.splash` | `{app:client}/src/derived` | `brand-splash.css` and the splash art. |
| `outputs.og` | `{app:api}/src/derived/brand/{slug}` | The og base card. |
| `outputs.email` | `{app:api}/src/derived/brand/{slug}` | The email header. |
| `outputs.telegram` | `brand/{slug}/telegram/out` | The BotFather uploads and texts. |
| `outputs.fonts` | `false` | Copies of the brand fonts. `false` turns a group off. |
| `docs` | `docs/brand` | The brand book folder. |

A folder with `{slug}` holds each brand. A folder without it holds the default brand only.
`{app:<name>}` is the folder of the app `<name>` of the `apps` section, so `{app:client}` is
`apps/client` in a project with the default apps.

## The Brand Folder {#the-brand-folder}

A brand lives in `brand/<slug>/`. These files are masters, and a person edits them:

- `brand.json`: the name, the colors, the copy, the social links, the manifest, the SEO text and the
  fonts.
- `logo-light.svg`: the lockup in light ink, for dark backgrounds.
- `logo-dark.svg`: the lockup in dark ink, for light backgrounds.
- `mark.svg`: the mark alone.
- `logo-square.svg`: a square with one `rect` that has `rx` (the tile) and the mark on it.

The suffix of a logo file names its ink, not its background. A master is an SVG with the text as
outlines. The build loads no font, so it refuses a `text` element and a link to a file. The folders
`fonts/` and `splash/` hold the faces with their licenses and the splash art.

### Creating a Brand {#creating-a-brand}

```bash
lw brand new podcasts --name Podcasts --seed '#7a3cff'
```

The command writes `brand.json` and template masters: a monogram tile, the two lockups and a splash
background, outlined from the template face (Noto Sans, SIL OFL) or from `--font`. A seed whose
colors fail the WCAG contrast check stops the command. Replace the template logos with your own
masters when you have them.

| Option | What it does |
|---|---|
| `--name`, `--title` | The short name and the default page title. |
| `--seed`, `--variant` | The seed color and the Material 3 variant. |
| `--brief <file>` | A brief for the brand book. |
| `--font <file> --family <name> [--licence <file>]` | Outline the template masters from your font. |
| `--force` | Overwrite existing files. |

### The brand.json File {#the-brand-json-file}

| Key | What it holds |
|---|---|
| `name`, `title` | The short name (the wordmark and the app name) and the default page title. |
| `colors.seed`, `colors.variant` | The seed color as `#rrggbb` and the variant (`tonal-spot` by default). The `ui` module makes every color role from them. |
| `colors.background` | The background of the splash, the og card and the BotFather picture. |
| `copy.tagline`, `copy.splashTitle` | One line for the bot about text (120 characters) and the splash line (60). |
| `social` | Links by network name. Each is a full `https:` or `tg:` URL, never an `@handle`. |
| `manifest` | `shortName`, `description`, `display`, `startUrl`, `backgroundColor`, `themeColor`, `orientation`, `categories`. |
| `seo` | `description`, `keywords` and `titleTemplate` with `%s`. |
| `og` | `image` (a hand-made 1200 by 630 card) and `alt`. Optional, because the build derives `og-base.png`. |
| `fonts` | `[{ family, role, file, licence }]` with `role` one of `display`, `text` or `mono`. |

## Building Derived Files {#building-derived-files}

```bash
lw brand build
```

The command derives every file of every brand into the folders of `outputs`, writes the brand book
blocks, `brand/preview.html` and `brand/render-env.json`. It writes only a file whose bytes change.

| Group | Files |
|---|---|
| `web` | `favicon.svg`, `favicon.ico`, `apple-touch-icon.png`, `icons/icon-192.png`, `icons/icon-512.png`, `icons/maskable-192.png`, `icons/maskable-512.png`, `manifest.webmanifest`, `brand.json` (the runtime facts) |
| `splash` | `brand-splash.css` with `--lw-brand-splash-*` properties, and `splash/*` |
| `og` | `og-base.svg` and `og-base.png` (1200 by 630): the background, the logo and an accent band |
| `email` | `email-header.png` (1200 by 240, shown at 600 by 120) |
| `telegram` | `userpic.png` (640 by 640), `description.png` (640 by 360) and `botfather.txt` |
| `fonts` | The faces and licenses of `brand.json`, when `outputs.fonts` is on |

The og base card has no text. The [Rendering](rendering.md) module adds the text of each page. The
files in `telegram/out/` are for BotFather, and an operator uploads them by hand.

### Checking the Build {#checking-the-build}

```bash
lw brand check
```

The command derives every file in memory and compares the bytes. It exits 1 and names each file that
is missing or differs. resvg draws every PNG with no machine font, and for one resvg version it gives
the same bytes on every platform. When a check fails and `render-env.json` names another platform or
resvg version, the check says so in a `note:` line. Add the check to the gate of the project:

```ts
modules: {
  // ...
  ci: { gate: [{ name: 'brand', cmd: 'lw brand check', when: ['brand/**', 'docs/brand/**'] }] },
},
```

> [!NOTE]
> Never edit a derived file by hand. The next `lw brand build` writes it again, and `lw brand check`
> fails until you do. Change the master and build.

`lw brand preview` writes `brand/preview.html` only: every master at its sizes, and every derived
image. Each command takes `--root <dir>` to run on the project in `dir`.

## Loading a Brand in Code {#loading-a-brand-in-code}

`brandProvider` binds `BRAND_LOADER` and reads every `brand.json` at boot. A missing folder or a bad
file fails the boot with a `BootError` that names the key `brand.dir` and the file.

```ts
import { BRAND_LOADER } from '@launchwrighthq/brand';

const { brand } = await app.get(BRAND_LOADER).load('podcasts');
brand.colors.seed; // '#7a3cff'
brand.social;
```

`load(slug)` checks the file and checks that each file it names exists. The errors are `brand.slug`,
`brand.missing`, `brand.read`, `brand.invalid` and `brand.asset` (the last two with `context.key`),
and `brand.dir`. The og templates of the `renderer` module take this `brand` as their `brand` prop.

## The Brand Book {#the-brand-book}

```bash
lw brand book podcasts
```

The command writes the brand book `docs/brand/podcasts.md` and its page `docs/brand/podcasts.html`.
`lw brand build` rewrites the `palette`, `type` and `logo` blocks of an existing book from
`brand.json`. The blocks sit between `lw-brand:<block>:start` and `lw-brand:<block>:end` comment
markers. The `lw-brand` skill runs the whole brand process with an agent.

## Reference {#reference}

- [Module brand](../reference/modules/brand.md): every config key, export and command.
- [Rendering](rendering.md): the og templates that use `brand.json`.
- [Telegram](telegram.md): the bot that uses the BotFather pictures.
