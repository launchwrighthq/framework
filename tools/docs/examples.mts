// The example registry of the docs site: the entries of config `build.examples` of the playground,
// the site folder of each example build, and the pages under `docs/site/examples/`. The docs
// navigation, the examples pages and the Pages workflow read this one list.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LaunchwrightError, resolveImport } from '@launchwrighthq/kernel';
import { DOCS_KITS } from './component-paths.mts';
import { DOCS_BASE } from './site-url.mts';

/** The fields of an entry of `build.examples` that the docs read, with the defaults of `lw example list`. */
export interface ExampleDocsEntry {
  name: string;
  title: string;
  kind: string;
  kit: 'react' | 'solid';
  frame: 'desktop' | 'phone';
  /** The URL base path of the build, such as `/framework/examples/admin/`. */
  base: string;
  platforms?: readonly string[] | undefined;
}

/** The project whose registry the docs publish. */
export const PLAYGROUND = fileURLToPath(new URL('../../playground/', import.meta.url));

/** The site folder of every example: `<DOCS_BASE>examples/`. */
const EXAMPLES_BASE = `${DOCS_BASE}examples/`;

/** The labels of the platform switch of a phone example. */
const PLATFORM_LABELS: Record<string, string> = { web: 'Web', telegram: 'Telegram Mini App', pwa: 'PWA' };

/**
 * The entries of `build.examples` of the playground, sorted by name, with every default set. The
 * config and the `build` module load from the playground, so this file needs no dependency on them.
 */
export async function exampleEntries(root: string = PLAYGROUND): Promise<ExampleDocsEntry[]> {
  const config = (await import(pathToFileURL(`${root}launchwright.config.ts`).href)) as { default: { modules: Record<string, unknown> } };
  const build = (await import(pathToFileURL(resolveImport('@launchwrighthq/build', root)).href)) as { exampleEntries(sections: Record<string, unknown>): ExampleDocsEntry[] };
  return build.exampleEntries(config.default.modules);
}

/** The docs page of an example: its own app for a desktop frame, the phone frame page for a phone frame. */
export function examplePage(entry: Pick<ExampleDocsEntry, 'name'>): string {
  return `/examples/${entry.name}/`;
}

/**
 * The folder of the example build under the site, such as `examples/admin/`. A desktop example is
 * the app at `<site>examples/<name>/`; a phone example puts its app below that folder, which holds
 * its phone frame page. Throws `docs.examples.base` for another base.
 */
export function exampleSitePath(entry: Pick<ExampleDocsEntry, 'name' | 'frame' | 'base'>): string {
  const own = `${EXAMPLES_BASE}${entry.name}/`;
  const fits = entry.frame === 'desktop' ? entry.base === own : entry.base.startsWith(own) && entry.base !== own;
  if (!fits) {
    const want = entry.frame === 'desktop' ? own : `a folder below ${own}, such as ${own}app/`;
    throw new LaunchwrightError('docs.examples.base', `docs.examples.base: example ${entry.name} has base ${entry.base}; the docs site needs ${want}`, { context: { name: entry.name } });
  }
  return entry.base.slice(DOCS_BASE.length);
}

/** The section name of the kit of an example, such as `Admin kit (React)`. */
function kitLabel(kit: ExampleDocsEntry['kit']): string {
  const found = DOCS_KITS.find((k) => k.kit === kit);
  return found === undefined ? kit : `${found.label} (${found.library})`;
}

/** The screenshot of an example that the recorder writes: `examples/<name>/screenshot.png` of the project. */
export function exampleScreenshot(name: string, root: string = PLAYGROUND): string {
  return join(root, 'examples', name, 'screenshot.png');
}

/** The images under `docs/site/public/examples/`: `<name>.png` for each entry that has a screenshot. */
export function exampleImages(entries: readonly ExampleDocsEntry[], root: string = PLAYGROUND): Map<string, Buffer> {
  const images = new Map<string, Buffer>();
  for (const entry of entries) {
    const file = exampleScreenshot(entry.name, root);
    if (existsSync(file)) images.set(`${entry.name}.png`, readFileSync(file));
  }
  return images;
}

// The image path is absolute under the site: the VitePress build puts the base in front of it.
function card(entry: ExampleDocsEntry, images: ReadonlySet<string>): string {
  const href = entry.frame === 'desktop' ? entry.base : `${DOCS_BASE}examples/${entry.name}/`;
  const host = entry.frame === 'desktop' ? 'Desktop browser' : `Phone frame: ${(entry.platforms ?? ['web']).map((p) => PLATFORM_LABELS[p] ?? p).join(', ')}`;
  const image = images.has(`${entry.name}.png`) ? `<img src="/examples/${entry.name}.png" alt="${entry.title}" loading="lazy">` : '';
  return `<a class="lw-example-card" href="${href}" target="_self">${image}<strong>${entry.title}</strong><span>${kitLabel(entry.kit)}</span><span>${host}</span></a>`;
}

/** The examples index page: one card per entry, with the screenshot of each entry that `images` names. */
export function examplesIndex(entries: readonly ExampleDocsEntry[], images: ReadonlySet<string> = new Set()): string {
  return `---
title: Examples
---

# Examples

Each example is a static build of a playground app on recorded API answers. It runs in the browser with no server.
You can create, change and delete records. A change stays until you reload the page.

<div class="lw-example-cards">
${entries.map((entry) => card(entry, images)).join('\n')}
</div>

The example registry is config \`build.examples\` of the playground. \`pnpm lw-docs gen\` writes this page from it.
[Example apps](/clients-ui/examples) tells how to record and build an example of your own app.

<style>
.lw-example-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); gap: 1rem; margin: 1.5rem 0; }
.lw-example-card { display: flex; flex-direction: column; gap: 0.25rem; padding: 1rem 1.25rem; border: 1px solid var(--vp-c-divider); border-radius: 12px; text-decoration: none !important; color: var(--vp-c-text-2) !important; }
.lw-example-card img { width: 100%; aspect-ratio: 16 / 10; object-fit: cover; object-position: top; margin-bottom: 0.5rem; border: 1px solid var(--vp-c-divider); border-radius: 8px; }
.lw-example-card strong { color: var(--vp-c-text-1); font-size: 1.1rem; }
.lw-example-card:hover { border-color: var(--vp-c-brand-1); }
</style>
`;
}

/** The phone frame page of a phone example: the app in an iframe, a platform switch, and the app full screen on a phone. */
export function phonePage(entry: ExampleDocsEntry): string {
  const platforms = (entry.platforms ?? ['web']).map((id) => ({ id, label: PLATFORM_LABELS[id] ?? id }));
  return `---
title: ${entry.title}
---

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useData } from 'vitepress';

const { isDark } = useData();
const platforms = ${JSON.stringify(platforms)};
const platform = ref(platforms[0].id);
const mounted = ref(false);
const src = computed(() => \`${entry.base}?platform=\${platform.value}&theme=\${isDark.value ? 'dark' : 'light'}\`);
onMounted(() => {
  if (window.matchMedia('(max-width: 640px)').matches) window.location.replace(src.value);
  mounted.value = true;
});
</script>

# ${entry.title}

The ${kitLabel(entry.kit)} app of the playground, on recorded API answers. Select a platform to see the app in that host.
In the Telegram Mini App, the app draws the Telegram header bar and its back button.
A change stays until you reload the page. On a phone, this page opens the app full screen.

<div class="lw-phone-switch" role="group" aria-label="Platform"><button v-for="p in platforms" :key="p.id" type="button" :aria-pressed="platform === p.id" @click="platform = p.id">{{ p.label }}</button></div>
<div class="lw-phone"><iframe v-if="mounted" :key="src" :src="src" title="${entry.title}"></iframe></div>
<p><a :href="src" target="_self">Open the app full screen</a></p>

<style>
.lw-phone-switch { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 1.5rem 0 1rem; }
.lw-phone-switch button { padding: 0.375rem 0.875rem; border: 1px solid var(--vp-c-divider); border-radius: 999px; font-size: 0.875rem; }
.lw-phone-switch button[aria-pressed='true'] { border-color: var(--vp-c-brand-1); color: var(--vp-c-brand-1); }
.lw-phone { width: 390px; max-width: 100%; height: 844px; margin: 0 auto 1rem; padding: 12px; border-radius: 44px; background: #111; box-shadow: 0 12px 40px rgb(0 0 0 / 25%); }
.lw-phone iframe { display: block; width: 100%; height: 100%; border: 0; border-radius: 32px; background: #fff; }
</style>
`;
}

/** One entry of a VitePress sidebar. `_self` makes a full page load, for an example app. */
export interface SidebarItem {
  text: string;
  link?: string;
  target?: string;
  items?: SidebarItem[];
}

/** The sidebar of the pages under `/examples/`: the index, then one link per example. */
export function examplesSidebar(entries: readonly Pick<ExampleDocsEntry, 'name' | 'title'>[]): SidebarItem[] {
  const items = entries.map((entry) => ({ text: entry.title, link: `/examples/${entry.name}/`, target: '_self' }));
  return [{ text: 'Examples', items: [{ text: 'All examples', link: '/examples/' }, ...items] }];
}

/**
 * The generated files under `docs/site/examples/`: the index, the frame page of each phone
 * example and the sidebar of the examples pages. `images` holds the names of the files of
 * `exampleImages`.
 */
export function exampleFiles(entries: readonly ExampleDocsEntry[], images: ReadonlySet<string> = new Set()): Map<string, string> {
  for (const entry of entries) exampleSitePath(entry);
  const files = new Map<string, string>([
    ['index.md', examplesIndex(entries, images)],
    ['sidebar.json', `${JSON.stringify(examplesSidebar(entries), null, 2)}\n`],
  ]);
  for (const entry of entries) if (entry.frame === 'phone') files.set(`${entry.name}/index.md`, phonePage(entry));
  return files;
}

/** One example build of the Pages workflow: `lw example build <name> --out <out>`. */
export interface ExampleBuildStep {
  name: string;
  /** The output folder: the site folder of the example under `dist`. */
  out: string;
  base: string;
}

/** The example builds of the Pages workflow, one per entry, into `dist` (the VitePress output folder). */
export function exampleBuildList(entries: readonly ExampleDocsEntry[], dist: string): ExampleBuildStep[] {
  const root = dist.endsWith('/') ? dist : `${dist}/`;
  return entries.map((entry) => ({ name: entry.name, out: `${root}${exampleSitePath(entry)}`, base: entry.base }));
}
