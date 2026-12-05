# @launchwrighthq/theme-default

The `default` theme of Launchwright. Its accent roles come from seed `#3b5bdb`
and variant `Fidelity` through the token pipeline of `@launchwrighthq/ui`. Its surfaces are grey
(`neutral: 'grey'`). Its font is Inter: `theme.css` imports `@fontsource-variable/inter`, so the
bundler of the app ships the font files. Its radius scale is 8 px (`sm`, controls), 12 px (`md`,
cards) and 16 px (`lg`, dialogs and screens).

## Use

```ts
import { uiProvider } from '@launchwrighthq/ui';
import { defaultThemeProvider } from '@launchwrighthq/theme-default';

createApp({ providers: [uiProvider, defaultThemeProvider], config: { ui: { theme: 'default' } } });
```

Import `@launchwrighthq/theme-default/theme.css` once in each app. It holds the `--lw-*`
variables and the kit classes. With Tailwind 4, also import
`@launchwrighthq/theme-default/tailwind.css`.

## Change the theme

1. Edit `src/index.mts`.
2. Run `pnpm --filter @launchwrighthq/theme-default build` (or `lw theme build themes/default`).
3. Commit `css/`. The test fails while `css/` differs from a fresh build.
