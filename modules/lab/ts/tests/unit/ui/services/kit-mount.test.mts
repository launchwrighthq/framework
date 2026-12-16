import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { kitEntry, kitHtml, projectStoryFiles, resolveFirst } from '../../../../src/ui/services/kit-mount.mts';
import { appBase, frameServerConfig } from '../../../../src/ui/services/mount.mts';

const ENTRY = {
  client: '/repo/node_modules/@launchwrighthq/client/src/index.mts',
  frameworkStories: '/fw/modules/ui/ts/src/solid/services/stories/index.mts',
  css: ['/repo/node_modules/@launchwrighthq/theme-default/css/theme.css', '/repo/apps/client/src/app.css'],
  projectStories: ['/repo/lab/kit/solid/save-bar.story.tsx'],
};

describe('kitEntry', () => {
  it('imports the CSS, the client, the framework stories and each project story by their /@fs/ paths', () => {
    const source = kitEntry({ kit: 'solid', ...ENTRY });
    expect(source).toContain('import "/@fs/repo/node_modules/@launchwrighthq/theme-default/css/theme.css";');
    expect(source).toContain('import "/@fs/repo/apps/client/src/app.css";');
    expect(source).toContain('import * as client from "/@fs/repo/node_modules/@launchwrighthq/client/src/index.mts";');
    expect(source).toContain('import { stories as framework } from "/@fs/fw/modules/ui/ts/src/solid/services/stories/index.mts";');
    expect(source).toContain('import * as story0 from "/@fs/repo/lab/kit/solid/save-bar.story.tsx";');
    expect(source).toContain('stories: [...framework, ...storiesOf(story0)]');
  });

  it('mounts with a Solid store for Solid and a React root for React', () => {
    expect(kitEntry({ kit: 'solid', ...ENTRY })).toContain("from 'solid-js/store'");
    expect(kitEntry({ kit: 'react', ...ENTRY })).toContain("from 'react-dom/client'");
  });
});

describe('kitHtml', () => {
  it('loads the virtual Kit entry into a page with the lab-cell root', () => {
    const html = kitHtml('react');
    expect(html).toContain('<div id="lab-cell"></div>');
    expect(html).toContain('src="/@id/__x00__virtual:lab-kit"');
  });
});

describe('projectStoryFiles', () => {
  it('lists the story files under lab/kit/<kit>/ and no other file', async () => {
    const root = await tmpDir();
    await mkdir(join(root, 'lab', 'kit', 'solid', 'forms'), { recursive: true });
    await writeFile(join(root, 'lab', 'kit', 'solid', 'save-bar.story.tsx'), 'export default {};');
    await writeFile(join(root, 'lab', 'kit', 'solid', 'forms', 'field.story.tsx'), 'export default {};');
    await writeFile(join(root, 'lab', 'kit', 'solid', 'notes.md'), '# notes');
    expect(await projectStoryFiles(root, 'solid')).toEqual([join(root, 'lab', 'kit', 'solid', 'forms', 'field.story.tsx'), join(root, 'lab', 'kit', 'solid', 'save-bar.story.tsx')]);
    expect(await projectStoryFiles(root, 'react')).toEqual([]);
  });
});

describe('resolveFirst', () => {
  it('refuses a package that no folder resolves, with lab.kit.resolve', async () => {
    const root = await tmpDir();
    expect(() => resolveFirst('@launchwrighthq/theme-nowhere/theme.css', [root])).toThrow(expect.objectContaining({ code: 'lab.kit.resolve' }));
  });
});

describe('frameServerConfig', () => {
  it('serves the client at the cell base with both plugins and another app under /lab/apps/<n>/ with the Kit plugin only', () => {
    const kit = { theme: 'default', css: [] };
    const client = frameServerConfig('/repo', '/repo/apps/client/vite.config.ts', 0, kit);
    const consoleApp = frameServerConfig('/repo', '/repo/apps/console/vite.config.ts', 1, kit);
    expect(client.base).toBe(appBase(0));
    expect(consoleApp).toMatchObject({ base: '/lab/apps/1/', root: '/repo/apps/console', cacheDir: '/repo/node_modules/.vite/lab-app-1' });
    expect((client.plugins ?? []).map((p) => (p as { name: string }).name)).toEqual(['launchwright:lab-cell', 'launchwright:lab-kit']);
    expect((consoleApp.plugins ?? []).map((p) => (p as { name: string }).name)).toEqual(['launchwright:lab-kit']);
  });
});
