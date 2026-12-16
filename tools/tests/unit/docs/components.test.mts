import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { componentFiles, sourceFinder } from '../../../docs/components.mts';
import { writeOrCheck } from '../../../docs/generate.mts';
import { makeCatalogue, makeStoryEntry, REACT_KIT, SOLID_KIT } from './support/story-entry.mts';

function writeTree(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

describe('componentFiles', () => {
  it('writes the overview, the sidebar and one page per story of each kit', () => {
    const react = makeCatalogue(REACT_KIT, [makeStoryEntry(), makeStoryEntry({ id: 'alert', group: 'Feedback' })]);
    const solid = makeCatalogue(SOLID_KIT, [makeStoryEntry({ group: 'Section Head' })]);
    expect([...componentFiles([react, solid]).keys()].sort()).toEqual(['index.md', 'react/controls/button.md', 'react/feedback/alert.md', 'sidebar.json', 'solid/section-head/button.md']);
  });

  it('names the page of a changed story in check mode until it is written', async () => {
    const dir = await tmpDir();
    writeOrCheck(componentFiles([makeCatalogue(REACT_KIT, [makeStoryEntry()])]), dir, false);
    const changed = componentFiles([makeCatalogue(REACT_KIT, [makeStoryEntry({ about: 'A button with a new about text.' })])]);
    expect(writeOrCheck(changed, dir, true).changed).toEqual(['react/controls/button.md']);
    writeOrCheck(changed, dir, false);
    expect(writeOrCheck(changed, dir, true).changed).toEqual([]);
  });

  it('deletes the page of a removed story', async () => {
    const dir = await tmpDir();
    writeOrCheck(componentFiles([makeCatalogue(REACT_KIT, [makeStoryEntry(), makeStoryEntry({ id: 'alert' })])]), dir, false);
    const files = componentFiles([makeCatalogue(REACT_KIT, [makeStoryEntry()])]);
    expect(writeOrCheck(files, dir, false).changed).toEqual(['index.md', 'react/controls/alert.md', 'sidebar.json']);
  });
});

describe('sourceFinder', () => {
  it('finds the component in the export folder of its module', async () => {
    const root = await tmpDir();
    writeTree(root, {
      'modules/ui/ts/package.json': JSON.stringify({ exports: { './react': './lib/react/index.mts' } }),
      'modules/ui/ts/lib/react/index.mts': "export { Button } from './controls.tsx';\n",
      'modules/ui/ts/lib/react/controls.tsx': 'export function Button() {}\n',
    });
    expect(sourceFinder(root, join(root, 'playground'))({ name: 'Button', from: '@launchwrighthq/ui/react' })).toBe('modules/ui/ts/lib/react/controls.tsx');
  });

  it('finds a project component in the apps of the project', async () => {
    const root = await tmpDir();
    writeTree(root, { 'playground/apps/client/components/notes-summary.tsx': 'export const NotesSummary = () => null;\n' });
    expect(sourceFinder(root, join(root, 'playground'))({ name: 'NotesSummary', from: undefined })).toBe('playground/apps/client/components/notes-summary.tsx');
  });

  it('gives nothing for a component that no file exports', async () => {
    const root = await tmpDir();
    writeTree(root, { 'playground/apps/client/view.tsx': 'function NotesSummary() {}\n' });
    expect(sourceFinder(root, join(root, 'playground'))({ name: 'NotesSummary', from: undefined })).toBeUndefined();
  });
});
