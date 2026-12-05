import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkVersion } from '../../../src/index.mts';
import { repo, writeFiles } from '../../support/repo.mts';

describe('checkVersion', () => {
  it('gives release.version.tag when tag v<VERSION> points at a commit with another VERSION', async () => {
    const r = await repo('1.4.0');
    r.git('tag', '-a', 'v1.5.0', '-m', 'v1.5.0');
    r.commit('chore(release): v1.5.0', { VERSION: '1.5.0\n', 'package.json': '{ "version": "1.5.0" }\n' });
    const tagged = r.git('rev-parse', 'v1.5.0^{commit}');
    expect(checkVersion(r.root).findings).toEqual([
      {
        code: 'release.version.tag',
        file: 'VERSION',
        message: `tag v1.5.0 points at ${tagged.slice(0, 7)}, whose VERSION holds 1.4.0`,
        context: { tag: 'v1.5.0', commit: tagged, tagged: '1.4.0', version: '1.5.0' },
      },
    ]);
  });

  it('passes when the tag points at a commit with the same VERSION', async () => {
    const r = await repo('1.4.0');
    r.git('tag', '-a', 'v1.4.0', '-m', 'v1.4.0');
    r.commit('fix: later');
    expect(checkVersion(r.root).findings).toEqual([]);
  });

  it('passes a tag whose commit predates the VERSION file', async () => {
    const r = await repo('1.4.0');
    r.git('rm', '-q', 'VERSION');
    r.commit('chore: before VERSION');
    r.git('tag', '-a', 'v1.4.0', '-m', 'v1.4.0');
    r.commit('chore: add VERSION', { VERSION: '1.4.0\n' });
    expect(checkVersion(r.root).findings).toEqual([]);
  });

  it('leaves out the tags of an outer repository for a project in a subfolder', async () => {
    const r = await repo('1.4.0');
    r.git('tag', '-a', 'v0.1.0', '-m', 'v0.1.0');
    const sub = join(r.root, 'app');
    mkdirSync(sub);
    writeFiles(sub, { VERSION: '0.1.0\n', 'package.json': '{ "version": "0.1.0" }\n' });
    r.commit('feat: add the app');
    expect(checkVersion(sub).findings).toEqual([]);
  });
});
