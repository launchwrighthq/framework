// The bundle guard. Each app of tools/fixtures/bundle-probe/ renders one kit Button: a Solid page, a
// React page, and a React console with one page. The guard builds the apps and fails on a file of
// another component, a CSS class of another component, a heavy dependency, or a gzip size more than
// 5 percent over budget.json.
//   node --import tsx tools/repo/bundle-probe.mts            check the apps
//   node --import tsx tools/repo/bundle-probe.mts --write    write the sizes to budget.json
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The part of the growth over the budget that passes. */
export const MAX_GROWTH = 0.05;
export const PROBE_DIR = join('tools', 'fixtures', 'bundle-probe');
const BUDGET_FILE = join(PROBE_DIR, 'budget.json');

/** The packages that no app with one Button loads, as folders of `node_modules`. */
export const HEAVY = ['recharts', 'react-grid-layout', 'd3-geo', 'qrcode-generator', '@material/material-color-utilities'] as const;

const KIT_CSS_DIR = join('modules', 'ui', 'ts', 'src', 'services', 'kit-css');
/** The component files of the kits, such as `modules/ui/ts/src/react/services/dialog.tsx`. */
const KIT_FILE = /\/modules\/ui\/ts\/src\/(?:react|solid)\/services\/([\w-]+)\.tsx$/;
/** The files of the console that a page with no chart, grid, board or map leaves out. */
const CONSOLE_FILE = /\/modules\/console\/ts\/src\/(?:console\/.+\.page\.tsx|react\/services\/(?:charts|chart-[\w-]+|funnel-[\w-]+|world-map[\w-]*|data-grid|board[\w-]*)\.(?:tsx|mts))$/;

export interface Probe {
  /** The folder of the app under `tools/fixtures/bundle-probe/`. */
  name: string;
  kit: 'react' | 'solid';
  /** The kit files, and the `kit-css` files of the same names, that the app may load. */
  families: readonly string[];
  /** A folder of CSS files that adapt kit classes, such as the padding of a form in a sheet. The app may hold those classes. */
  adapts?: string;
}

/** `context` holds the class function. */
const BUTTON = ['button', 'context'] as const;

/** What the shell of the console draws around each page, down to the dialogs of `useConfirm`. */
const SHELL = [
  'alert', 'avatar', 'badge', 'card', 'check-inputs', 'confirm', 'confirm-provider', 'count', 'dialog', 'facts', 'field', 'menu', 'modal',
  'option-list', 'overlay-layer', 'section-head', 'select', 'skeleton', 'spinner', 'tab-strip', 'tabs', 'text-input', 'toaster', 'tooltip',
] as const;

export const PROBES: readonly Probe[] = [
  { name: 'solid', kit: 'solid', families: BUTTON },
  { name: 'react', kit: 'react', families: BUTTON },
  // The shell of the console draws its own title row, badges, toasts, menus and dialogs.
  { name: 'console', kit: 'react', families: [...BUTTON, ...SHELL], adapts: join('modules', 'console', 'ts', 'src', 'react', 'services', 'css') },
];

export interface ProbeOutput {
  /** The files that put code into the bundle, as absolute paths with `/` separators. */
  files: string[];
  css: string;
  /** The gzip bytes of the whole output. */
  size: { js: number; css: number };
}

export type Budget = Readonly<Record<string, { js: number; css: number }>>;

interface OutputChunk {
  type: 'chunk';
  code: string;
  modules: Record<string, { renderedLength: number }>;
}
interface OutputAsset {
  type: 'asset';
  fileName: string;
  source: string | Uint8Array;
}
interface PluginContext {
  resolve(source: string, importer: string, options: object): Promise<unknown>;
}

const uiRequire = (root: string): NodeJS.Require => createRequire(join(root, 'modules', 'ui', 'ts', 'package.json'));

/** Resolves each bare import of an app from the console and the ui package, as the workspace hoists no package. */
function packageImports(root: string) {
  const from = ['console', 'ui'].map((module) => join(root, 'modules', module, 'ts', 'package.json'));
  return {
    name: 'lw-probe-package-imports',
    enforce: 'pre' as const,
    async resolveId(this: PluginContext, source: string, importer: string | undefined, options: object) {
      if (importer?.includes('/bundle-probe/') !== true || !/^[\w@]/.test(source) || source.includes(':')) return null;
      for (const file of from) {
        const found = await this.resolve(source, file, { ...options, skipSelf: true });
        if (found !== null) return found;
      }
      return null;
    },
  };
}

const gzip = (text: string): number => gzipSync(text).length;
const pathOf = (id: string): string => (id.split('?')[0] ?? id).replaceAll('\\', '/');

/** Builds the app `name` in memory for production. */
export async function buildProbe(root: string, name: string, kit: Probe['kit']): Promise<ProbeOutput> {
  const load = (specifier: string): Promise<unknown> => import(pathToFileURL(uiRequire(root).resolve(specifier)).href);
  const { build } = (await load('vite')) as { build: (config: object) => Promise<unknown> };
  const solid = kit === 'solid' ? ((await load('vite-plugin-solid')) as { default: () => unknown }).default() : null;
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  let result: { output: Array<OutputChunk | OutputAsset> };
  try {
    result = (await build({
      root: join(root, PROBE_DIR, name),
      configFile: false,
      logLevel: 'silent',
      build: { write: false, reportCompressedSize: false },
      plugins: [packageImports(root), solid],
      // The tsconfig of the ui package keeps the JSX for the Solid compiler, so the React apps name their own.
      ...(solid === null ? { oxc: { jsx: { runtime: 'automatic', importSource: 'react' } } } : {}),
    })) as typeof result;
  } catch (cause) {
    throw new LaunchwrightError('bundle_probe.build', `The bundle probe ${name} does not build.`, { cause, context: { name } });
  } finally {
    if (before === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = before;
  }
  const chunks = result.output.filter((o) => o.type === 'chunk');
  const css = result.output.flatMap((o) => (o.type === 'asset' && o.fileName.endsWith('.css') ? [String(o.source)] : []));
  const files = chunks.flatMap((c) => Object.entries(c.modules).flatMap(([id, m]) => (m.renderedLength > 0 ? [pathOf(id)] : [])));
  const total = (texts: string[]): number => texts.reduce((n, text) => n + gzip(text), 0);
  return { files: [...new Set(files)].sort(), css: css.join('\n'), size: { js: total(chunks.map((c) => c.code)), css: total(css) } };
}

const classesOf = (css: string): Set<string> => new Set([...css.matchAll(/\.(lw-[\w-]+)/g)].map((m) => m[1] ?? ''));

const cssFiles = (folder: string): string[] => readdirSync(folder).filter((f) => f.endsWith('.css'));

/** The class names of the kit files that `families` does not name, without the ones that `adapts` names. */
function foreignClasses(root: string, { families, adapts }: Probe): Set<string> {
  const own = new Set(adapts === undefined ? [] : cssFiles(join(root, adapts)).flatMap((file) => [...classesOf(readFileSync(join(root, adapts, file), 'utf8'))]));
  const foreign = new Set<string>();
  for (const file of cssFiles(join(root, KIT_CSS_DIR))) {
    const into = families.includes(file.slice(0, -'.css'.length)) ? own : foreign;
    for (const name of classesOf(readFileSync(join(root, KIT_CSS_DIR, file), 'utf8'))) into.add(name);
  }
  return new Set([...foreign].filter((name) => !own.has(name)));
}

/** What the output holds that an app with one Button does not need, one line per finding. */
export function contentFindings(root: string, probe: Probe, output: ProbeOutput): string[] {
  const heavy = HEAVY.filter((name) => output.files.some((file) => file.includes(`/node_modules/${name}/`)));
  const parts = output.files.filter((file) => {
    const family = KIT_FILE.exec(file)?.[1];
    return family === undefined ? CONSOLE_FILE.test(file) : !probe.families.includes(family);
  });
  const foreign = foreignClasses(root, probe);
  const classes = [...classesOf(output.css)].filter((name) => foreign.has(name)).sort();
  return [
    ...heavy.map((name) => `${probe.name}: the bundle holds ${name}. Import it from a subpath only.`),
    ...parts.map((file) => `${probe.name}: the bundle holds ${file.slice(file.indexOf('/modules/') + 1)}, which no part of the page uses.`),
    ...(classes.length === 0 ? [] : [`${probe.name}: the CSS holds the classes of other components: ${classes.join(', ')}.`]),
  ];
}

/** Each size over its budget by more than MAX_GROWTH, and each app with no budget. */
export function sizeFindings(name: string, size: ProbeOutput['size'], budget: Budget): string[] {
  const allowed = budget[name];
  if (allowed === undefined) return [`${name}: ${BUDGET_FILE} has no entry. Run node --import tsx tools/repo/bundle-probe.mts --write.`];
  return (['js', 'css'] as const).flatMap((kind) => {
    if (size[kind] <= allowed[kind] * (1 + MAX_GROWTH)) return [];
    const growth = ((size[kind] / allowed[kind] - 1) * 100).toFixed(1);
    return [`${name}: ${kind} is ${size[kind]} bytes gzip, ${growth} percent over the budget of ${allowed[kind]}. For an intended rise, run node --import tsx tools/repo/bundle-probe.mts --write.`];
  });
}

export const readBudget = (root: string): Budget => JSON.parse(readFileSync(join(root, BUDGET_FILE), 'utf8')) as Budget;

async function main(root: string, write: boolean): Promise<void> {
  const sizes: Record<string, ProbeOutput['size']> = {};
  const findings: string[] = [];
  for (const probe of PROBES) {
    const output = await buildProbe(root, probe.name, probe.kit);
    sizes[probe.name] = output.size;
    findings.push(...contentFindings(root, probe, output), ...(write ? [] : sizeFindings(probe.name, output.size, readBudget(root))));
  }
  if (write) writeFileSync(join(root, BUDGET_FILE), `${JSON.stringify(sizes, null, 2)}\n`);
  console.log(JSON.stringify(sizes));
  for (const finding of findings) console.error(finding);
  if (findings.length > 0) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(fileURLToPath(new URL('../..', import.meta.url)), process.argv.includes('--write'));
