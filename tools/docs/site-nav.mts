// The top navigation of the docs site: Components, and Examples when the example registry has an
// entry. `lw-docs gen` writes it to `docs/site/.vitepress/nav.json`.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { DOCS_KITS } from './component-paths.mts';

export interface NavItem {
  text: string;
  link?: string;
  items?: NavItem[];
  activeMatch?: string;
  /** `_self` makes a full page load, for a page that the docs app does not render. */
  target?: string;
}

/** One entry of the example registry, as `exampleEntries()` of `examples.mts` gives it. */
export interface ExampleNavEntry {
  name: string;
  title: string;
}

/** The registry reader. Another file adds it; without it the site has no Examples entry. */
const EXAMPLES_FILE = new URL('./examples.mts', import.meta.url);

export async function loadExampleEntries(): Promise<ExampleNavEntry[]> {
  if (!existsSync(fileURLToPath(EXAMPLES_FILE))) return [];
  const mod = (await import(EXAMPLES_FILE.href)) as { exampleEntries?: () => Promise<ExampleNavEntry[]> };
  if (typeof mod.exampleEntries !== 'function') throw new LaunchwrightError('docs.examples', 'docs.examples: tools/docs/examples.mts exports no exampleEntries function');
  return mod.exampleEntries();
}

export function siteNav(examples: readonly ExampleNavEntry[]): NavItem[] {
  const components: NavItem = {
    text: 'Components',
    activeMatch: '^/components/',
    items: DOCS_KITS.map((kit) => ({ text: kit.label, link: `/components/#${kit.anchor}` })),
  };
  if (examples.length === 0) return [components];
  const items: NavItem[] = [{ text: 'All examples', link: '/examples/' }, ...examples.map((entry) => ({ text: entry.title, link: `/examples/${entry.name}/`, target: '_self' }))];
  return [components, { text: 'Examples', activeMatch: '^/examples/', items }];
}
