// `lw theme new <name>`: the files of a new theme package. The CSS is built, so the package works
// before the first `lw theme build`.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { camel } from '@launchwrighthq/kernel/text';
import { VARIANTS, type Variant } from '../../services/scheme.mts';
import { defineTheme } from '../../services/theme.mts';
import { themeFiles } from './files.mts';

export interface ThemeSkeletonInput {
  /** The theme id: lower case, digits and `-`. */
  name: string;
  /** The npm package name. Default: `theme-<name>`. */
  packageName?: string;
  /** Default: `#3b5bdb`, the seed of the `default` theme. */
  seed?: string;
  /** Default: `TonalSpot`. */
  variant?: Variant;
  /** The `@launchwrighthq/ui` version range the package depends on. */
  uiVersion: string;
}

/** The files of a new theme package, by path relative to its folder. Throws for a bad name or seed. */
export function themeSkeleton(input: ThemeSkeletonInput): Array<{ path: string; text: string }> {
  const seed = input.seed ?? '#3b5bdb';
  const variant = input.variant ?? 'TonalSpot';
  if (!VARIANTS.includes(variant)) {
    throw new LaunchwrightError('ui.tokens.invalid', `variant ${JSON.stringify(variant)} is not one of ${VARIANTS.join(', ')}`);
  }
  const theme = defineTheme({ name: input.name, seed, variant });
  const id = camel(input.name);
  const pkg = {
    name: input.packageName ?? `theme-${input.name}`,
    version: '0.1.0',
    private: true,
    type: 'module',
    exports: { '.': './src/index.mts', './theme.css': './css/theme.css', './kit.css': './css/kit.css', './tailwind.css': './css/tailwind.css' },
    dependencies: { '@launchwrighthq/ui': input.uiVersion },
  };
  const index = [
    `// The ${input.name} theme. Change the seed or the variant, then run \`lw theme build\`.`,
    "import { defineTheme, themeProvider } from '@launchwrighthq/ui/theme';",
    '',
    `export const ${id}Theme = defineTheme({ name: '${input.name}', seed: '${theme.tokens.source.seed}', variant: '${variant}' });`,
    '',
    `/** Add it to the providers and set config \`ui.theme\` to '${input.name}'. */`,
    `export const ${id}ThemeProvider = themeProvider(${id}Theme);`,
    '',
    `export default ${id}Theme;`,
    '',
  ].join('\n');
  const readme = [
    `# ${pkg.name}`,
    '',
    `The \`${input.name}\` theme for Launchwright. The colour roles come from seed \`${theme.tokens.source.seed}\` and variant \`${variant}\`.`,
    '',
    '- Change the theme in `src/index.mts`, then run `lw theme build` to write `css/theme.css`, `css/kit.css` and `css/tailwind.css`.',
    `- Add \`${id}ThemeProvider\` to the app providers and set \`ui: { theme: '${input.name}' }\` in the config.`,
    '- Import `css/theme.css` once in each app. Each kit component brings its own rules. With Tailwind 4, also import `css/tailwind.css`.',
    '- A plain HTML page also links `css/kit.css`, which holds every kit rule.',
    '',
  ].join('\n');
  return [
    { path: 'package.json', text: `${JSON.stringify(pkg, null, 2)}\n` },
    { path: 'src/index.mts', text: index },
    { path: 'README.md', text: readme },
    ...themeFiles(theme),
  ];
}
