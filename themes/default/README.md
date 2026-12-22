# @launchwrighthq/theme-default

The `default` theme of Launchwright. Its accent roles come from seed `#cf1717`
and variant `Fidelity` through the token pipeline of `@launchwrighthq/ui`. Its surfaces are grey
(`neutral: 'grey'`). Its `roles` option pins some roles to exact values: the primary red `#cf1717`
(`#ff4d4d` in dark mode), its soft shade `primary-container`, the ink `#0a0a0a`, the muted text
`#595959`, the field border `outline` `#878787` and the card border `outline-variant` `#c8c8cc`.
Its font is Inter: `theme.css` imports `@fontsource-variable/inter`, so the bundler of the app
ships the font files. Its radius scale is 12 px (`sm`: buttons, fields, chips and navigation
items), 20 px (`md`: cards) and 20 px (`lg`: dialogs and screens).

## Use

```ts
import { uiProvider } from '@launchwrighthq/ui';
import { defaultThemeProvider } from '@launchwrighthq/theme-default';

createApp({ providers: [uiProvider, defaultThemeProvider], config: { ui: { theme: 'default' } } });
```

Import `@launchwrighthq/theme-default/theme.css` once in each app. It holds the `--lw-*`
variables. Each component of `@launchwrighthq/ui` brings its own rules. With Tailwind 4, also
import `@launchwrighthq/theme-default/tailwind.css`. A page with no component import, such as
plain HTML, also loads `@launchwrighthq/theme-default/kit.css`, which holds every kit rule.

## Change the theme

1. Edit `src/index.mts`.
2. Run `pnpm --filter @launchwrighthq/theme-default build` (or `lw theme build themes/default`).
3. Commit `css/`. A change to a CSS part of the kit also changes `css/kit.css`, so build again. The test fails while `css/` differs from a fresh build.
