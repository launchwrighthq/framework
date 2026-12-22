// The `default` theme of Launchwright. The accent roles come from one seed and a variant through
// the token pipeline of @launchwrighthq/ui. The surfaces are grey (chroma 0). `roles` pins the red
// accent, its soft shade, the ink and the borders to exact values; the pipeline gives the rest.
// The theme CSS imports Inter. After a change here, run
// `pnpm --filter @launchwrighthq/theme-default build` (or `lw theme build themes/default`) and
// commit css/.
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
      // White text on a red this light is below 4.5:1, so the text takes the darkest tone of the red.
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

/** Registers the theme with `ui`. Set config `ui.theme` to `default`. */
export const defaultThemeProvider = themeProvider(defaultTheme);

export default defaultTheme;
