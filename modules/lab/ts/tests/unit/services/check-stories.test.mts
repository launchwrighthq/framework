import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { type CheckReport, checkLab } from '../../../src/services/check.mts';
import { fakeGit, labProject } from '../../support/lab-project.mts';

const require = createRequire(import.meta.url);
const REACT_PLUGIN = pathToFileURL(require.resolve('@vitejs/plugin-react')).href;
const REACT_CONFIG = `const react = (await import(${JSON.stringify(REACT_PLUGIN)})).default;
export default { plugins: [react()] };
`;

/** A project story with no import: the fields that `defineStory` gives, with `fields` over them. */
function storyFile(fields: Record<string, unknown>): string {
  const story = { id: 'save-bar', group: 'Project', title: 'Save Bar', name: 'SaveBar', about: '', layout: 'centered', controls: {}, presets: {}, ...fields };
  return `export default { ...${JSON.stringify(story)}, component: () => null, render: undefined, from: undefined };\n`;
}

let report: CheckReport = { failures: [], notices: [] };

beforeAll(async () => {
  // The project has a React app only, so its Solid story has no app to load it.
  const root = await labProject({
    'apps/console/vite.config.mjs': REACT_CONFIG,
    'lab/kit/react/no-group.story.tsx': storyFile({ id: 'save-bar', group: '' }),
    'lab/kit/react/repeat.story.tsx': storyFile({ id: 'button' }),
    'lab/kit/react/size.story.tsx': storyFile({ id: 'size-pick', controls: { size: { kind: 'select', options: ['sm', 'md'], default: 'xl' } } }),
    'lab/kit/solid/note.story.tsx': storyFile({ id: 'note' }),
  });
  report = await checkLab(root, { git: fakeGit(), client: 'apps/client/vite.config.mjs', apps: ['apps/console/vite.config.mjs'] });
});

const lines = (): string[] => report.failures.map((f) => `${f.slug}: ${f.message}`);

describe('checkLab stories', () => {
  it('fails a project story whose id repeats a framework story', () => {
    expect(report.failures).toContainEqual({ slug: 'kit/react', message: 'story button: the id button repeats', fix: 'Give the story a slug id that no framework or project story of the kit uses.' });
  });

  it('fails a project story with an empty group', () => {
    expect(lines()).toContain('kit/react: story save-bar: the group is empty');
  });

  it('fails a control default outside its options', () => {
    expect(lines()).toContain('kit/react: story size-pick: the default of size is not one of sm, md');
  });

  it('fails the stories of a kit with no app and names lab.apps', () => {
    const solid = report.failures.filter((f) => f.slug === 'kit/solid');
    expect(solid).toEqual([{ slug: 'kit/solid', message: expect.stringContaining('No app of lab.client and lab.apps renders the solid kit') as string, fix: 'Add the Vite config of a solid app to lab.apps, or move the stories out of lab/kit/solid/.' }]);
  });

  it('reports no fault of the framework stories', () => {
    expect(lines().filter((line) => line.startsWith('kit/react'))).toEqual([
      'kit/react: story save-bar: the group is empty',
      'kit/react: story button: the id button repeats',
      'kit/react: story size-pick: the default of size is not one of sm, md',
    ]);
  });
});
