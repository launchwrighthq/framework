// Loads the story catalogue of each kit from the playground, finds the component file of each story
// and gives the files of `docs/site/components/`.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { loadStoryCatalogue, type StoryCatalogueEntry } from '../../modules/lab/ts/src/services/story-catalogue.mts';
import { componentSidebar, type KitCatalogue, renderComponentIndex, renderComponentPage } from './component-pages.mts';
import { componentFile, DOCS_KITS } from './component-paths.mts';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'stories']);
const CODE_FILE = /\.(mts|ts|tsx)$/;
const STORY_FILE = /\.stor(y|ies)\.[a-z]+$/;

function codeFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith('.') || SKIP_DIRS.has(entry.name) ? [] : codeFiles(path);
    return CODE_FILE.test(entry.name) && !STORY_FILE.test(entry.name) ? [path] : [];
  });
}

function exportTarget(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value !== 'object' || value === null) return undefined;
  const conditions = value as Record<string, unknown>;
  return exportTarget(conditions.import ?? conditions.default);
}

/** The folders that may define a component imported from `from`: the folder of the export, then the package source. */
function searchDirs(repoRoot: string, projectRoot: string, from: string | undefined): string[] {
  if (from === undefined || !from.startsWith('@launchwrighthq/')) return [join(projectRoot, 'apps'), join(projectRoot, 'lab')];
  const [, module = '', ...sub] = from.split('/');
  const pkgDir = join(repoRoot, 'modules', module, 'ts');
  const manifest = join(pkgDir, 'package.json');
  if (!existsSync(manifest)) return [];
  const exports = (JSON.parse(readFileSync(manifest, 'utf8')) as { exports?: Record<string, unknown> }).exports ?? {};
  const target = exportTarget(exports[sub.length === 0 ? '.' : `./${sub.join('/')}`]);
  return [...(target === undefined ? [] : [dirname(join(pkgDir, target))]), join(pkgDir, 'src')];
}

/** Finds the file that exports each component by name. It reads each file once. */
export function sourceFinder(repoRoot: string, projectRoot: string): (entry: Pick<StoryCatalogueEntry, 'name' | 'from'>) => string | undefined {
  const lists = new Map<string, string[]>();
  const texts = new Map<string, string>();
  const list = (dir: string): string[] => {
    if (!lists.has(dir)) lists.set(dir, codeFiles(dir).sort());
    return lists.get(dir) ?? [];
  };
  const read = (file: string): string => {
    if (!texts.has(file)) texts.set(file, readFileSync(file, 'utf8'));
    return texts.get(file) ?? '';
  };
  return (entry) => {
    const defines = new RegExp(`^export\\s+(?:default\\s+)?(?:async\\s+)?(?:function\\*?|const|let|class)\\s+${entry.name}\\b`, 'm');
    for (const dir of searchDirs(repoRoot, projectRoot, entry.from)) {
      const file = list(dir).find((candidate) => defines.test(read(candidate)));
      if (file !== undefined) return relative(repoRoot, file).split('\\').join('/');
    }
    return undefined;
  };
}

/** The catalogue of each kit of the playground, with the component file of each story. */
export async function loadKitCatalogues(repoRoot: string, projectRoot: string): Promise<KitCatalogue[]> {
  const find = sourceFinder(repoRoot, projectRoot);
  const catalogues: KitCatalogue[] = [];
  for (const kit of DOCS_KITS) {
    let entries: StoryCatalogueEntry[];
    try {
      entries = await loadStoryCatalogue({ root: projectRoot, kit: kit.kit });
    } catch (cause) {
      throw new LaunchwrightError('docs.components', `docs.components: the ${kit.kit} stories of ${projectRoot} did not load`, { cause, context: { kit: kit.kit } });
    }
    const sources = new Map(entries.flatMap((entry) => {
      const source = find(entry);
      return source === undefined ? [] : [[entry.id, source] as const];
    }));
    catalogues.push({ kit, entries, sources });
  }
  return catalogues;
}

/** The files of `docs/site/components/`: the overview, one page per story of each kit and `sidebar.json`. */
export function componentFiles(catalogues: readonly KitCatalogue[]): Map<string, string> {
  const files = new Map<string, string>([['index.md', renderComponentIndex(catalogues)]]);
  for (const { kit, entries, sources } of catalogues) {
    for (const entry of entries) files.set(componentFile(kit.kit, entry.group, entry.id), renderComponentPage(kit, entry, sources.get(entry.id)));
  }
  files.set('sidebar.json', `${JSON.stringify(componentSidebar(catalogues), null, 2)}\n`);
  return files;
}
