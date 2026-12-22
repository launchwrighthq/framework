import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { STORY_GROUPS } from '@launchwrighthq/ui/stories';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadStoryCatalogue, type StoryCatalogueEntry } from '../../../src/services/story-catalogue.mts';
import { writeFiles } from '../../support/lab-project.mts';

const require = createRequire(import.meta.url);
/** The build package lists the Solid plugin; this package lists the React plugin. */
const BUILD_ENTRY = require.resolve('@launchwrighthq/build');
const REACT_PLUGIN = pathToFileURL(require.resolve('@vitejs/plugin-react')).href;

/** The Solid plugin ships CommonJS for require, which the config loader does not run as a module. */
const SOLID_CONFIG = `import { createRequire } from 'node:module';
const solid = createRequire(${JSON.stringify(BUILD_ENTRY)})('vite-plugin-solid');
export default { plugins: [(solid.default ?? solid)({ ssr: true })] };
`;
const REACT_CONFIG = `const react = (await import(${JSON.stringify(REACT_PLUGIN)})).default;
export default { plugins: [react()] };
`;

/** A project story with no import: the fields that `defineStory` gives. */
const PROJECT_STORY = `export default { id: 'save-bar', group: 'Project', title: 'Save Bar', name: 'SaveBar', component: () => null, render: undefined, about: 'The bar under a form.', from: undefined, layout: 'fill', controls: { label: { kind: 'text', default: 'Save' } }, presets: { long: { label: 'Save every change' } } };\n`;

const APPS = ['apps/client/vite.config.mjs', 'apps/console/vite.config.mjs'];

let root = '';
const catalogues: Record<'react' | 'solid', StoryCatalogueEntry[]> = { react: [], solid: [] };

beforeAll(async () => {
  root = await tmpDir();
  await writeFiles(root, {
    'apps/client/vite.config.mjs': SOLID_CONFIG,
    'apps/console/vite.config.mjs': REACT_CONFIG,
    'lab/kit/react/save-bar.story.tsx': PROJECT_STORY,
  });
  catalogues.react = await loadStoryCatalogue({ root, kit: 'react', apps: APPS });
  catalogues.solid = await loadStoryCatalogue({ root, kit: 'solid', apps: APPS });
});

describe('loadStoryCatalogue', () => {
  it.each(['react', 'solid'] as const)('gives 48 or more %s stories with unique ids in the kit groups', (kit) => {
    const framework = catalogues[kit].filter((s) => s.id !== 'save-bar');
    expect(framework.length).toBeGreaterThanOrEqual(48);
    expect(new Set(framework.map((s) => s.id)).size).toBe(framework.length);
    for (const story of framework) expect(STORY_GROUPS).toContain(story.group);
    const paths = [`@launchwrighthq/ui/${kit}`, `@launchwrighthq/ui/${kit}/qr`];
    for (const story of framework) expect(paths).toContain(story.from);
  });

  it.each(['react', 'solid'] as const)('gives each %s story its controls, presets, defaults and layout as plain data', (kit) => {
    const button = catalogues[kit].find((s) => s.id === 'button');
    expect(button).toMatchObject({ group: 'Controls', title: 'Button', name: 'Button', layout: 'centered' });
    expect(Object.keys(button?.presets ?? {}).length).toBeGreaterThan(0);
    expect(Object.keys(button?.defaults ?? {})).toEqual(Object.keys(button?.controls ?? {}).filter((key) => button?.controls[key]?.kind !== 'action'));
    expect(JSON.parse(JSON.stringify(catalogues[kit]))).toEqual(catalogues[kit]);
  });

  it('puts the project stories of the kit after the framework stories', () => {
    expect(catalogues.react.at(-1)).toEqual({
      id: 'save-bar',
      group: 'Project',
      title: 'Save Bar',
      name: 'SaveBar',
      about: 'The bar under a form.',
      layout: 'fill',
      controls: { label: { kind: 'text', default: 'Save' } },
      presets: { long: { label: 'Save every change' } },
      defaults: { label: 'Save' },
    });
    expect(catalogues.solid.some((s) => s.id === 'save-bar')).toBe(false);
  });

  it('refuses a kit that no app renders with lab.kit.app', async () => {
    await expect(loadStoryCatalogue({ root, kit: 'solid', apps: ['apps/console/vite.config.mjs'] })).rejects.toMatchObject({ code: 'lab.kit.app' });
  });
});
