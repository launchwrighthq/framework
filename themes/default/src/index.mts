// The `default` theme of Launchwright. The accent roles come from one seed and a
// variant through the token pipeline of @launchwrighthq/ui. The surfaces are grey (chroma 0). The
// theme CSS imports Inter, so the first face of the font stack loads. After a change here, run
// `pnpm --filter @launchwrighthq/theme-default build` (or `lw theme build themes/default`) and
// commit css/.
import { defineTheme, themeProvider } from '@launchwrighthq/ui';

export const defaultTheme = defineTheme({
  name: 'default',
  seed: '#3b5bdb',
  variant: 'Fidelity',
  neutral: 'grey',
  fontImports: ['@fontsource-variable/inter'],
  scale: {
    radius: { sm: '8px', md: '12px', lg: '16px' },
    font: { sans: '"Inter Variable", Inter, ui-sans-serif, system-ui, sans-serif' },
  },
});

/** Registers the theme with `ui`. Set config `ui.theme` to `default`. */
export const defaultThemeProvider = themeProvider(defaultTheme);

export default defaultTheme;
