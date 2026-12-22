// The links of a commit on the git binary, in a repository of a temp folder.
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { commitTree, execGit } from '../../../src/index.mts';
import { dockerfileInputs } from '../../../src/services/dockerfile-inputs.mts';

describe('commitTree', () => {
  it('names the symbolic links of the commit, and a copied link gives its target as input', async () => {
    const root = await tmpDir();
    const git = execGit(root);
    const run = async (...args: string[]): Promise<string> => {
      const r = await git.git(args);
      expect(r.code, `git ${args.join(' ')}: ${r.stderr}`).toBe(0);
      return r.stdout.trim();
    };
    await mkdir(join(root, 'brand', 'acme'), { recursive: true });
    await writeFile(join(root, 'brand', 'acme', 'brand.json'), '{}\n');
    await symlink('acme', join(root, 'brand', 'current'));
    await writeFile(join(root, 'Dockerfile'), 'FROM nginx\nCOPY brand/current/brand.json /srv/\n');
    await run('init', '--quiet');
    await run('add', '.');
    await run('-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'files');
    const tree = await commitTree(git, await run('rev-parse', 'HEAD'));
    expect([...(tree.links ?? [])]).toEqual(['brand/current']);
    const found = await dockerfileInputs(tree, { dockerfile: 'Dockerfile', context: '.', appPath: '.' });
    expect(found).toEqual({ inputs: ['brand/current/', 'brand/acme/brand.json/'], unread: [] });
  });
});
