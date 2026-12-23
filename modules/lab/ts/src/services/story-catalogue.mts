// The story catalogue of a kit in Node, for a docs generator: the framework stories of the kit and
// the project stories in `lab/kit/<kit>/`, loaded through the Vite SSR loader with the plugins of
// the app that renders the kit. It loads Vite only when called.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type Story, type StoryEntry, storyDefaults, storyEntry } from '@launchwrighthq/ui/stories';
import { appConfigs, labConfig } from '../config.mts';
import type { UiKitName } from './kit-protocol.mts';

/** One story of a catalogue: its entry and the props of its controls before any edit. */
export interface StoryCatalogueEntry extends StoryEntry {
  defaults: Record<string, unknown>;
}

export interface StoryCatalogueOptions {
  /** The project root. */
  root: string;
  kit: UiKitName;
  /** The Vite configs of `lab.client` and `lab.apps`, relative to the root. Default: the defaults of section `lab`. */
  apps?: readonly string[];
}

const LAB_DIR = fileURLToPath(new URL('../../', import.meta.url));

function storiesOf(mod: Record<string, unknown>, file: string): Story[] {
  const list = Array.isArray(mod.stories) ? (mod.stories as Story[]) : mod.default === undefined ? [] : [mod.default as Story];
  for (const story of list) {
    if (typeof story !== 'object' || story === null || typeof story.id !== 'string') {
      throw new LaunchwrightError('lab.kit.story', `${file} exports a story that defineStory did not make.`, { context: { file } });
    }
  }
  return list;
}

/** The stories of `kit`, framework stories first, as plain data. Throws `lab.kit.app` when no app renders the kit. */
export async function loadStoryCatalogue(opts: StoryCatalogueOptions): Promise<StoryCatalogueEntry[]> {
  const { findKitApp, sharedConfig } = await import('../ui/services/kit-app.mts');
  const { frameworkStoryFiles, projectStoryFiles } = await import('../ui/services/kit-mount.mts');
  const { createServer, mergeConfig } = await import('vite');
  const app = await findKitApp(opts.root, opts.apps ?? appConfigs(labConfig.parse({})), opts.kit, { command: 'serve', mode: 'development', isSsrBuild: true, isPreview: false });
  const server = await createServer({
    // lucide-solid ships JSX source under the solid condition; outside the Vite transform the
    // loader takes its DOM build, which throws "Client-only API called on the server side".
    ...mergeConfig(sharedConfig(app), { ssr: { noExternal: ['lucide-solid'] } }),
    configFile: false,
    root: app.appDir,
    appType: 'custom',
    logLevel: 'silent',
    clearScreen: false,
    cacheDir: join(opts.root, 'node_modules', '.vite', `lab-catalogue-${opts.kit}`),
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    plugins: app.config.plugins ?? [],
  });
  try {
    const files = [...frameworkStoryFiles(opts.kit, LAB_DIR, [app.appDir, opts.root]), ...(await projectStoryFiles(opts.root, opts.kit))];
    const stories: Story[] = [];
    for (const file of files) stories.push(...storiesOf((await server.ssrLoadModule(file)) as Record<string, unknown>, file));
    return stories.map((story) => ({ ...storyEntry(story), defaults: storyDefaults(story) }));
  } catch (cause) {
    if (cause instanceof LaunchwrightError) throw cause;
    throw new LaunchwrightError('lab.kit.catalogue', `The ${opts.kit} stories of ${app.configFile} did not load.`, { cause, context: { kit: opts.kit } });
  } finally {
    await server.close();
  }
}
