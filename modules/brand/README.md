# brand

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `brand` module holds the brand of each tenant and derives every brand asset from it. A
file under `brand/<slug>/` is a master that a person edits. Every other brand
file is derived, and `lw brand build` is its only writer. `lw brand check` derives every file again
in memory and fails when a file on disk differs by one byte.

| Side | Package | Import |
|---|---|---|
| TS, server and Node | `@launchwrighthq/brand` | `brandSchema`, `BrandLoader`, `brandProvider`, `BRAND_LOADER`, `brandConfig` |
| TS, Node build only | `@launchwrighthq/brand/build` | `planBuild`, `deriveBrand`, `newBrand`, `bookMarkdown`, `runThemeBrand` (resvg, harfbuzzjs) |

The module has no Python side and no drivers. The skill `lw-brand` (`harness/skills/lw-brand/`,
registered in `harness.toml`) runs the brand process with an agent.

## The folder

```
brand/
  <slug>/
    brand.json          name, title, colours, copy, social links, manifest, SEO text, og, fonts
    logo-light.svg      the lockup in light ink, for dark grounds
    logo-dark.svg       the lockup in dark ink, for light grounds
    mark.svg            the mark alone
    logo-square.svg     a square: one <rect> with rx (the tile) and the mark on it
    fonts/              the faces the brand uses, with their licences
    splash/             splash art, copied to the app as it is
    telegram/out/       GENERATED: the BotFather uploads (an operator uploads them by hand)
  preview.html          GENERATED: every master at its sizes, and every derived image
  render-env.json       GENERATED: the platform and the resvg version of the last build
```

The suffix of a logo file names its ink, not its ground. A master is SVG with the text as
outlines: the build loads no font, so it refuses a `<text>` element and a link to a file.

## brand.json

The schema is a superset of the schema that `tenancy` had: a file that passed there parses here to
the same value. `tenancy` re-exports the schema and the loader.

| Key | Meaning |
|---|---|
| `name`, `title` | The short name (the wordmark, the app name) and the default page title. |
| `colors.seed`, `colors.variant` | The seed colour (`#rrggbb`) and the Material 3 variant (`tonal-spot` by default). The `ui` token pipeline makes every role from them. |
| `colors.background` | The ground of the splash, the og card and the BotFather picture. Default: a surface role. |
| `copy.tagline`, `copy.splashTitle` | One line for the bot's about text (120 characters), and the splash line (60). |
| `social` | Links by network name. Each one is a full `https:` or `tg:` URL, never an `@handle`. |
| `manifest` | `shortName`, `description`, `display`, `startUrl`, `backgroundColor`, `themeColor`, `orientation`, `categories`. |
| `seo` | `description`, `keywords`, `titleTemplate` (with `%s`). |
| `og` | `image` (a hand-made 1200 x 630 card) and `alt`. Optional: the build derives `og-base.png`. |
| `fonts` | `[{ family, role, file, licence }]`, with `role` one of `display`, `text`, `mono`. |
| `icons` | The icon files of the earlier tenancy form. A brand with masters needs none. |

`BrandLoader.load(slug)` checks the file and checks that each file it names exists. Errors:
`brand.slug`, `brand.missing`, `brand.read`, `brand.invalid` (context `key`), `brand.asset`
(context `key`), `brand.dir`. `new BrandLoader(dir, { codePrefix })` changes the first part of the
codes; `tenancy` uses `tenancy.brand`.

## Commands

| Command | Does |
|---|---|
| `lw brand new <slug> [--name N] [--title T] [--seed #rrggbb] [--variant V] [--brief FILE] [--font FILE --family NAME [--licence FILE]] [--force]` | Writes `brand.json` and template masters: a monogram tile, the two lockups and a splash ground, outlined from the template face (Noto Sans, SIL OFL) or from `--font`. A seed whose roles fail the WCAG check stops it. |
| `lw brand build` | Derives every file of every brand into the folders of `brand.outputs`, writes the brand book blocks and pages, `brand/preview.html` and `brand/render-env.json`. It writes only a file whose bytes change. |
| `lw brand check` | Derives every file in memory and compares bytes. Exit 1 names each file that is missing or differs. |
| `lw brand preview` | Writes `brand/preview.html` only. |
| `lw brand book <slug> [--brief FILE] [--force]` | Writes the brand book `docs/brand/<slug>.md` and its page `docs/brand/<slug>.html`. |

Each command takes `--root DIR` to run on the project in `DIR`. The skill's dry run uses it.

Add the check to the gate in `launchwright.config.ts`:

```ts
ci: { gate: [{ name: 'brand', cmd: 'lw brand check', when: ['brand/**', 'docs/brand/**'] }] },
```

## What the build derives

| Group | Files | From |
|---|---|---|
| `web` | `favicon.svg`, `favicon.ico` (16, 32, 48), `apple-touch-icon.png` (180), `icons/icon-192.png`, `icons/icon-512.png`, `icons/maskable-192.png`, `icons/maskable-512.png`, `manifest.webmanifest`, `brand.json` (the runtime facts: name, title, copy, social) | `logo-square.svg`, `brand.json` |
| `splash` | `brand-splash.css` (`--lw-brand-splash-*` properties, the logo and mark as data URIs), `splash/*` | the masters, `splash/` |
| `og` | `og-base.svg`, `og-base.png` (1200 x 630): the ground, the logo, an accent band. The `renderer` module adds the text. | the logo for the ground |
| `email` | `email-header.png` (1200 x 240, shown at 600 x 120) | `logo-dark.svg` |
| `telegram` | `userpic.png` (640 x 640), `description.png` (640 x 360), `botfather.txt` (name, about, description) | `logo-square.svg`, the logo for the ground |
| `fonts` | the faces and licences of `brand.json` `fonts` | `fonts/` |

The apple touch icon squares the tile corners (`rx="0"`): iOS and Android crop the corners
themselves. The maskable icon scales the content of the square about its centre until the ink of
the mark is inside the centre circle of 80 % of the side, on a full-bleed ground of the tile fill.

The brand book of a brand with `docs/brand/<slug>.md` gets its `palette`, `type` and `logo`
blocks (between `<!-- lw-brand:<block>:start -->` and `:end -->`) rewritten from `brand.json`, and
its page written again.

resvg draws every PNG with no machine font. For one resvg version it gives the same bytes on every
platform, so the check compares PNG files byte for byte. When a check fails and `render-env.json`
names another platform or resvg version, the check says so in a `note:` line.

## Config keys

Section `brand` of `launchwright.config.ts`. Each path is relative to the project root.

| Key | Default | Meaning |
|---|---|---|
| `dir` | `brand` | The master folders `<dir>/<slug>/`. |
| `default` | the only brand | The brand that writes an output folder without `{slug}`. With two or more brands, a folder without `{slug}` needs it. |
| `publicPath` | `/` | The URL path of the `web` folder, for the icon URLs of the manifest. |
| `outputs.web` | `apps/client/public` | The `web` group. |
| `outputs.splash` | `apps/client/src/derived` | The `splash` group. |
| `outputs.og` | `apps/api/src/derived/brand/{slug}` | The `og` group. |
| `outputs.email` | `apps/api/src/derived/brand/{slug}` | The `email` group. |
| `outputs.telegram` | `brand/{slug}/telegram/out` | The `telegram` group. |
| `outputs.fonts` | `false` | The `fonts` group. `false` turns a group off. |
| `docs` | `docs/brand` | The brand book folder. |

`brandProvider` binds `BRAND_LOADER` and reads every `brand.json` at boot. A missing folder or a
bad file fails boot with a `BootError` that names the key `brand.dir` and the file.

## lw theme brand

`lw theme brand` of the `ui` module is an alias of `runThemeBrand`: the brand files of a theme
package (wordmark, mark, favicon, app and maskable icons, og base) from the theme's roles and a
font. Its `--check` compares every file byte for byte.

## Example

```bash
lw brand new acme --name Acme --seed '#1f6f5c'   # brand/acme/ with template masters
lw brand build                                    # icons, manifest, splash, og, email, Telegram
lw brand check                                    # exit 0
lw brand book acme                                # docs/brand/acme.md and .html
```

```ts
import { createApp } from '@launchwrighthq/kernel';
import { BRAND_LOADER, brandProvider } from '@launchwrighthq/brand';

const app = createApp({ providers: [brandProvider], config: { brand: { dir: 'brand' } } });
await app.boot();
const { brand } = await app.get(BRAND_LOADER).load('acme'); // brand.colors.seed, brand.social
```

## Tests

`pnpm --filter @launchwrighthq/brand test`. The build and check tests write a project to a temp
folder. The skill test runs the `lw brand` lines of `dry-run.sh` on `dry-run/brief.json`. The
template face is `ts/templates/fonts/NotoSans-Subset.ttf`, a Basic Latin subset of Noto Sans under
the SIL Open Font License (`OFL.txt`).

## Links

- Reference: [brand](../../docs/site/reference/modules/brand.md).
- Guide: [Brand](../../docs/site/digging-deeper/brand.md).
