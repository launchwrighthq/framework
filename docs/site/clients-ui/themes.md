---
title: Themes
sources:
  - modules/ui/README.md
  - modules/ui/module.toml
  - modules/ui/ts/src/config.mts
  - modules/ui/ts/src/provider.mts
  - modules/ui/ts/src/tokens.mts
  - modules/ui/ts/src/services/theme.mts
  - modules/ui/ts/src/services/scheme.mts
  - modules/ui/ts/src/services/status.mts
  - modules/ui/ts/src/services/contrast.mts
  - modules/ui/ts/src/services/css.mts
  - modules/ui/ts/src/commands/theme.command.mts
  - modules/ui/ts/src/brand/services/files.mts
  - modules/ui/ts/src/brand/services/skeleton.mts
  - modules/ui/stubs/apps/api/src/providers/theme.provider.mts
  - themes/default/README.md
  - themes/default/package.json
  - themes/default/src/index.mts
  - themes/default/scripts/build.mts
synced:
  commit: 4dd507ed7
  hash: sha256:866b5ea496bf2c8f857b71e9e8b04288825a12c9a37e437e9bce99a27e062661
---

# Themes

- [Introduction](#introduction)
- [The Default Theme](#the-default-theme)
- [Creating a Theme](#creating-a-theme)
  - [The Theme File](#the-theme-file)
  - [Registering the Theme](#registering-the-theme)
- [Tokens](#tokens)
  - [Seed and Variant](#seed-and-variant)
  - [Exact Role Values](#exact-role-values)
  - [Status Roles](#status-roles)
  - [The Contrast Check](#the-contrast-check)
- [Radii and Fonts](#radii-and-fonts)
- [Building the CSS](#building-the-css)
  - [CSS Variables](#css-variables)
  - [Tailwind](#tailwind)
  - [Checking the CSS](#checking-the-css)
- [Component Overrides](#component-overrides)
- [Mail and Open Graph Layouts](#mail-and-og-layouts)
- [Brand Files](#brand-files)
- [Reading the Theme in Code](#reading-the-theme-in-code)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A theme is a package. It turns one seed colour and a variant into every colour role of the product,
in a light mode and a dark mode. It also holds the radii, the font stack, the classes that it adds
to the kit components and the layouts of emails and share images. A brand change is one line: change
the seed. The `default` theme ships with the framework, and `lw theme new` makes one of your own.
This page makes a theme for the `podcasts` project and selects it. [UI Kit](ui-kit.md) explains the
components that read the theme.

## The Default Theme {#the-default-theme}

`lw new` selects the `default` theme, which is the package `@launchwrighthq/theme-default`. It has
the red seed `#cf1717`, the variant `Fidelity`, grey surfaces and the Inter font, which its CSS
imports. Its `roles` pin the red accent, its soft shade, the ink `#0a0a0a`, the muted text, and the
field and card borders to exact values. Its radii are 12 pixels for buttons, fields, chips and
navigation items (`sm`), and 20 pixels for cards (`md`) and for dialogs and screens (`lg`):

```ts
// themes/default/src/index.mts
import { defineTheme, themeProvider } from '@launchwrighthq/ui/theme';

export const defaultTheme = defineTheme({
  name: 'default',
  seed: '#cf1717',
  variant: 'Fidelity',
  neutral: 'grey',
  roles: {
    light: {
      primary: '#cf1717',
      'on-primary': '#ffffff',
      'primary-container': '#fde8e8',
      'on-primary-container': '#a31212',
      'on-background': '#0a0a0a',
      'on-surface': '#0a0a0a',
      'on-surface-variant': '#595959',
      outline: '#878787',
      'outline-variant': '#c8c8cc',
    },
    dark: {
      primary: '#ff4d4d',
      'on-primary': '#410001',
      'primary-container': '#3d1010',
      'on-primary-container': '#ffb3b3',
      'on-background': '#f5f5f5',
      'on-surface': '#f5f5f5',
      'outline-variant': '#3a3a3a',
    },
  },
  fontImports: ['@fontsource-variable/inter'],
  scale: {
    radius: { sm: '12px', md: '20px', lg: '20px' },
    font: { sans: '"Inter Variable", Inter, ui-sans-serif, system-ui, sans-serif' },
  },
});

export const defaultThemeProvider = themeProvider(defaultTheme);

export default defaultTheme;
```

The config key `ui.theme` names the active theme. A project that likes the default needs no more.

## Creating a Theme {#creating-a-theme}

`lw theme new <name>` writes a theme package to `themes/<name>` by default. The options are
`--dir`, `--seed`, `--variant` and `--package`. The name is lower case letters, digits and `-`. The
command refuses a folder that exists and is not empty. The root `package.json` of a project lists
`packages/*` as a workspace, so the `podcasts` theme goes there, with a scoped package name. It has
a teal seed and the `Content` variant:

```bash
lw theme new podcasts --dir packages/theme --package @podcasts/theme --seed '#0277BD' --variant Content
```

The command prints one line for each file. The package already holds its CSS, so it works before
the first build. The lines below assume that the project is in `/work/podcasts`, and the paths are
absolute:

```text
wrote /work/podcasts/packages/theme/package.json
wrote /work/podcasts/packages/theme/src/index.mts
wrote /work/podcasts/packages/theme/README.md
wrote /work/podcasts/packages/theme/css/theme.css
wrote /work/podcasts/packages/theme/css/kit.css
wrote /work/podcasts/packages/theme/css/tailwind.css
```

Without `--package`, the name is `theme-<name>`. The package exports `.`, `./theme.css`,
`./kit.css` and `./tailwind.css`.

### The Theme File {#the-theme-file}

The file `src/index.mts` holds the whole theme. The command lower-cases the seed:

```ts
// packages/theme/src/index.mts
import { defineTheme, themeProvider } from '@launchwrighthq/ui/theme';

export const podcastsTheme = defineTheme({ name: 'podcasts', seed: '#0277bd', variant: 'Content' });

/** Add it to the providers and set config `ui.theme` to 'podcasts'. */
export const podcastsThemeProvider = themeProvider(podcastsTheme);

export default podcastsTheme;
```

`defineTheme` throws `ui.theme.invalid` for a bad name or a bad `fontImports` entry (an empty
string or one with a line break). A bad seed or variant throws `ui.tokens.invalid`.

### Registering the Theme {#registering-the-theme}

A theme provider adds the theme to the registry of `ui`. The config then selects it by name.
The package is in a workspace, so `npm install` links it and an app imports it by its package
name. The `lw new` stub keeps the theme provider of the project in one file, which you change to
the new theme:

```ts
// apps/api/src/providers/theme.provider.mts
import { podcastsThemeProvider } from '@podcasts/theme';

export default podcastsThemeProvider;
```

```ts
// launchwright.config.ts
modules: {
  // ...
  ui: { theme: 'podcasts' },
},
```

The boot fails with `BootError` and the code `ui.theme.unknown` when no provider registers the
name. The message lists the registered themes. Two providers with one name fail with
`ui.theme.duplicate`.

## Tokens {#tokens}

### Seed and Variant {#seed-and-variant}

`buildTokens({ seed, variant, contrast, neutral })` gives `{ source, light, dark }`. Each mode holds the 49
Material 3 colour roles as hex, for example `primary`, `on-primary` and `surface-container-high`,
and 16 status roles. The seed is a `#rrggbb` colour. The variant is one of `TonalSpot`, `Fidelity`,
`Content`, `Vibrant`, `Expressive`, `Neutral`, `Monochrome`, `Rainbow` and `FruitSalad`. `contrast`
runs from 0 (standard, the default) to 1 (highest). `defineTheme` calls `buildTokens` for you:

```ts
export const podcastsTheme = defineTheme({ name: 'podcasts', seed: '#0277bd', variant: 'Content', contrast: 0.5 });
```

Each variant tints the surfaces, the outlines and the text roles with the seed hue. Set
`neutral: 'grey'` to give these roles chroma 0. The accent roles keep the seed. An admin screen
often reads better on grey:

```ts
export const podcastsTheme = defineTheme({ name: 'podcasts', seed: '#0277bd', variant: 'Content', neutral: 'grey' });
```

An unknown `neutral` throws `ui.tokens.invalid`.

### Exact Role Values {#exact-role-values}

A brand colour is often one exact value, and the seed gives a role near it, not equal to it.
`roles` sets some roles of a mode to exact `#rrggbb` values, over the roles from the seed. Give
`light`, `dark` or both. The other roles keep the values of the seed:

```ts
export const podcastsTheme = defineTheme({
  name: 'podcasts',
  seed: '#0277bd',
  variant: 'Content',
  roles: { light: { primary: '#0277bd', 'on-surface': '#0a0a0a' } },
});
```

The contrast check runs on the result. An unknown role or a value that is not `#rrggbb` throws
`ui.tokens.invalid`. A pair that fails after the change throws `ui.tokens.contrast`. In dark mode,
white text on a light red is below 4.5:1, so the default theme gives its dark `on-primary` the
darkest tone of the red.

### Status Roles {#status-roles}

The status tones are `success`, `warning`, `danger` and `info` (`STATUS_TONES`). Each tone has four
roles: `<tone>`, `on-<tone>`, `<tone>-container` and `on-<tone>-container`. A tone keeps the hue and
the chroma of its base colour in `STATUS_BASES` in every theme, so green always means success. The
tones follow the mode and the contrast level of the theme.

### The Contrast Check {#the-contrast-check}

`buildTokens` checks the role pairs of `CONTRAST_PAIRS` against WCAG, in light and in dark. The
status pairs are in the check. A text pair below 4.5:1 or a non-text pair below 3:1 throws
`LaunchwrightError` with the code `ui.tokens.contrast`. The message starts with
`colour roles fail the WCAG contrast check:` and names each pair, its mode and its ratio. `defineTheme`
puts the theme name in front of it. Raise `contrast` or change the seed to fix a failure.

## Radii and Fonts {#radii-and-fonts}

`scale` sets the radii and the font stacks. A key that you leave out keeps its default of
`DEFAULT_SCALE`:

| Key | Default |
|---|---|
| `radius.sm`, `radius.md`, `radius.lg` | `6px`, `10px`, `16px` (the default theme sets `12px`, `20px`, `20px`) |
| `radius.full` | `9999px` |
| `font.sans` | `system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif` |
| `font.mono` | `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` |

```ts
export const podcastsTheme = defineTheme({
  name: 'podcasts',
  seed: '#0277bd',
  variant: 'Content',
  scale: { radius: { md: '14px' }, font: { sans: '"Source Sans 3", system-ui, sans-serif' } },
});
```

A font stack only names a face. To ship the face, add its stylesheet package to `fontImports` and to
the dependencies of the theme package. The theme CSS then opens with one `@import` per entry, and
the bundler of each app copies the font files:

```ts
export const podcastsTheme = defineTheme({
  name: 'podcasts',
  seed: '#0277bd',
  variant: 'Content',
  fontImports: ['@fontsource/source-sans-3'],
  scale: { font: { sans: '"Source Sans 3", system-ui, sans-serif' } },
});
```

`defineTheme` throws `ui.theme.invalid` for an empty entry or an entry with a line break.

## Building the CSS {#building-the-css}

After you change the theme, build its CSS. The command takes the package folder, or the current
folder:

```bash
lw theme build packages/theme
```

It prints `wrote <path>` for `css/theme.css`, `css/kit.css` and `css/tailwind.css`. Commit the three
files.

### CSS Variables {#css-variables}

`css/theme.css` holds the `--lw-color-<role>` variables, the radii, the fonts, the shadows and the
focus ring. It holds no component rule. `--lw-shadow-card` is the soft shadow of a card,
`0 1px 3px` at 10 % of the shadow colour. The focus ring is a 1 px line of the primary role in a
4 px halo of the primary at 25 %. Light applies on `:root` and under
`[data-theme="light"]`. Dark applies under `prefers-color-scheme: dark`, unless the root element has
`data-theme="light"`, and always under `[data-theme="dark"]`. The first lines of the file of the
`default` theme are:

```text
/* GENERATED by @launchwrighthq/ui from seed #cf1717, variant Fidelity, contrast 0, grey neutrals. Do not edit: change the theme and run lw theme build. */

@import "@fontsource-variable/inter";

@layer theme, base, components.lw-kit, components.lw-console, utilities;

:root,
[data-theme="light"] {
  color-scheme: light;
  --lw-color-primary: #cf1717;
  --lw-color-on-primary: #ffffff;
```

Import the file once in each app, as [UI Kit](ui-kit.md#loading-the-styles) shows.

`css/kit.css` holds the rules of every kit component. An app that imports the components does not
need it, because each component brings its own rules. Load it in a page with no component import,
such as a server page or a plain HTML file that uses the `lw-` classes.

### Tailwind {#tailwind}

`css/tailwind.css` is an `@theme inline` block that maps each role to its variable. With Tailwind 4,
the classes `bg-primary` and `text-on-surface` follow the mode:

```tsx
<main class="bg-surface text-on-surface">
  <button class="bg-primary text-on-primary">Play</button>
</main>
```

### Checking the CSS {#checking-the-css}

The generated files must match the theme. `lw theme build --check` writes nothing. It prints each
file that differs and exits 1:

```bash
lw theme build packages/theme --check
```

After an edit of `css/tailwind.css` by hand, the output is:

```text
/work/podcasts/packages/theme/css/tailwind.css: differs; run lw theme build
```

A missing file reads `missing` instead of `differs`. Run the check in the gate of the project, so a
theme change cannot land without its CSS.

## Component Overrides {#component-overrides}

The `components` map adds classes to the parts of a kit component. The classes come after the kit
classes. `KIT_PARTS` of `@launchwrighthq/ui` lists the parts of each component:

```ts
export const podcastsTheme = defineTheme({
  name: 'podcasts',
  seed: '#0277bd',
  variant: 'Content',
  components: { button: { root: 'rounded-full' }, card: { title: 'tracking-tight' } },
});
```

The kit reads the map through `KitProvider`. Pass `theme.components` to it, as
[UI Kit](ui-kit.md#styling-the-components) shows.

## Mail and Open Graph Layouts {#mail-and-og-layouts}

A theme also gives the layout of an email and the base of a share image. Both come from the light
roles, because most mail clients show light colours. `mail` and `og` override single keys:

| Layout | Defaults | Read by |
|---|---|---|
| `mail` | 600 pixels wide; colours from the `surface-container`, `on-surface`, `outline-variant` and `primary` roles; the sans font; the `md` radius | The `mail` module |
| `og` | 1200 by 630 pixels, 64 pixels of padding; colours from the `surface`, `on-surface` and `primary` roles | The `renderer` module |

```ts
export const podcastsTheme = defineTheme({
  name: 'podcasts',
  seed: '#0277bd',
  variant: 'Content',
  mail: { width: 560 },
  og: { padding: 80 },
});
```

[Mail](../digging-deeper/mail.md) shows how a template uses the mail layout.

## Brand Files {#brand-files}

The wordmark, the favicon, the app icons and the share base image belong to the `brand` module.
`lw theme brand [DIR] --text TEXT --font FILE [--out OUT] [--check]` is an alias of the brand
build, and it needs `lw add brand`. For the brands of a project, use `lw brand build` and
`lw brand check`, as [Brand](../digging-deeper/brand.md) shows.

## Reading the Theme in Code {#reading-the-theme-in-code}

The `ui` provider binds `THEMES` (the registry) at register and `THEME` (the active theme) at boot.
Server code reads the colours from `THEME`:

```ts
import { THEME, THEMES, uiProvider } from '@launchwrighthq/ui';
import { createApp } from '@launchwrighthq/kernel';
import { podcastsThemeProvider } from '@podcasts/theme';

const app = createApp({
  providers: [uiProvider, podcastsThemeProvider],
  config: { ui: { theme: 'podcasts' } },
});
await app.boot();

const theme = app.get(THEME);
console.log(theme.tokens.light.primary, theme.mail.width, [...app.get(THEMES).keys()]);
```

The Mini App takes its header colours from the same tokens with `chromeColors(theme.tokens)`. See
[Client Apps](client-apps.md#starting-the-mini-app).

## Testing {#testing}

A theme is data, so a unit test builds it. `defineTheme` throws `ui.tokens.contrast` when a pair
fails, so a theme that imports without an error passes the check. This test also checks the status
roles and that the committed CSS is current. `themeCss` gives the text that `lw theme build` writes:

```ts
// packages/theme/tests/unit/theme.test.mts
import { readFileSync } from 'node:fs';
import { themeCss } from '@launchwrighthq/ui/theme';
import { describe, expect, it } from 'vitest';
import { podcastsTheme } from '../../src/index.mts';

describe('the podcasts theme', () => {
  it('builds without a contrast error', () => {
    expect(podcastsTheme.tokens.light.primary).toMatch(/^#[0-9a-f]{6}$/);
    expect(podcastsTheme.tokens.dark['on-danger']).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('matches the committed CSS', () => {
    const css = readFileSync(new URL('../../css/theme.css', import.meta.url), 'utf8');
    expect(css).toBe(themeCss(podcastsTheme).css);
  });
});
```

## Reference {#reference}

- [Module ui](../reference/modules/ui.md): the exports, the commands and the config key.
- [UI Kit](ui-kit.md): the components that read the theme.
- [Client Apps](client-apps.md): the apps that load the CSS.
- [Mail](../digging-deeper/mail.md) and [Brand](../digging-deeper/brand.md): the readers of the mail layout and the brand files.
