import { describe, expect, it } from 'vitest';
import { commitTree } from '../../../src/services/commit-tree.mts';
import { dockerfileInputs, layerNotes, unreadNotes } from '../../../src/services/dockerfile-inputs.mts';
import { pathMatches } from '../../../src/services/image-inputs.mts';
import { FakeGitTree } from '../../support/git-tree.mts';

const FILES = ['apps/api/src/main.mts', 'brand/acme/brand.json', 'brand/acme/.theme.json', 'brand/other/brand.json', 'config/a.json', 'config/deep/b.json', 'contracts/apps.json', 'env.toml', 'launchwright.config.ts', 'pages/[id]/page.tsx', 'pages/i/page.tsx', 'README.md'];

/** Symbolic links of a commit: each path and its target. */
const LINKS: Record<string, string> = {
  'brand.json': 'brand/acme/brand.json',
  'brand/current': 'acme',
  'latest.json': './brand/current/brand.json',
  'live/theme': '../brand/current',
  'loop-a': 'loop-b',
  'loop-b': 'loop-a',
  deeper: 'deeper/deeper',
  'outside.json': '../other/brand.json',
  'absolute.json': '/etc/brand.json',
  'dangling.json': 'brand/none.json',
};

/** What the Dockerfile `lines` make inputs of `FILES`, `links` and `more`, the lines it cannot read and its layer findings. */
async function read(lines: string[], context = '.', links: Record<string, string> = {}, more: Record<string, string> = {}) {
  const git = new FakeGitTree();
  for (const path of Object.keys(links)) git.links.add(path);
  const files = { ...Object.fromEntries(FILES.map((f) => [f, `${f}\n`])), ...links, ...more };
  const tree = await commitTree(git, git.commit({ ...files, Dockerfile: ['FROM node:22', ...lines, ''].join('\n') }));
  const where = { dockerfile: 'Dockerfile', context, appPath: 'apps/api' };
  const found = await dockerfileInputs(tree, where);
  return { files: Object.keys(files).filter((f) => found.inputs.some((g) => pathMatches(f, g))), unread: unreadNotes('Dockerfile', found.unread), notes: await layerNotes(tree, where) };
}

describe('dockerfileInputs', () => {
  it.each([
    ['a file', 'COPY brand/acme/brand.json /app/', ['brand/acme/brand.json']],
    ['a folder', 'ADD ./brand/acme/ /app/brand/', ['brand/acme/brand.json', 'brand/acme/.theme.json']],
    ['a glob, dot files included', 'COPY brand/acme/* /app/', ['brand/acme/brand.json', 'brand/acme/.theme.json']],
    ['a glob that matches a folder', 'COPY config/* /app/', ['config/a.json', 'config/deep/b.json']],
    ['a glob in the middle of a path', 'COPY --parents brand/*/brand.json ./', ['brand/acme/brand.json', 'brand/other/brand.json']],
    ['a glob over folders', 'COPY --parents **/brand.json ./', ['brand/acme/brand.json', 'brand/other/brand.json']],
    ['a path that may be absent', 'COPY confi[g] env.tom[l] ./', ['config/a.json', 'config/deep/b.json', 'env.toml']],
    ['the JSON form', 'COPY ["env.toml", "/app/"]', ['env.toml']],
    ['the app folder in a build arg', 'COPY $LW_APP_PATH/src ${LW_APP_PATH}/src', ['apps/api/src/main.mts']],
    ['a copy from another stage', 'COPY --from=build /config /app/', []],
  ])('reads the files of %s', async (_name, line, files) => {
    expect(await read([line])).toMatchObject({ files, unread: [] });
  });

  it('takes a path with an escaped bracket as that path only', async () => {
    expect((await read(['COPY pages/[[]id]/page.tsx ./'])).files).toEqual(['pages/[id]/page.tsx']);
  });

  it('adds the files that an app reads at boot for a copy of the whole root context', async () => {
    expect((await read(['COPY . .'])).files).toEqual(['contracts/apps.json', 'env.toml', 'launchwright.config.ts']);
  });

  it('counts each source from the build context', async () => {
    expect((await read(['COPY acme ./'], 'brand')).files).toEqual(['brand/acme/brand.json', 'brand/acme/.theme.json']);
    expect((await read(['COPY . .'], './brand/other/')).files).toEqual(['brand/other/brand.json']);
  });

  it('names each line with another variable, a URL or a wrong glob and still reads the other sources', async () => {
    const found = await read(['COPY $BRAND/brand.json $LW_APP_PATHS env.toml ./', 'ADD https://example.com/a.tgz /tmp/', 'COPY config/[z-a] ./']);
    expect(found.files).toEqual(['env.toml']);
    const why = 'a build variable, a URL or a wrong glob is no input of the image tag';
    expect(found.unread).toEqual([
      `Dockerfile line 2 copies $BRAND/brand.json, $LW_APP_PATHS: ${why}`,
      `Dockerfile line 3 copies https://example.com/a.tgz: ${why}`,
      `Dockerfile line 4 copies config/[z-a]: ${why}`,
    ]);
  });
});

describe('dockerfileInputs: symbolic links', () => {
  it.each([
    ['a link to a file', 'COPY brand.json /srv/', ['brand/acme/brand.json', 'brand.json']],
    ['a path under a link to a folder', 'COPY brand/current/brand.json /srv/', ['brand/acme/brand.json', 'brand/current']],
    ['a link to a folder', 'COPY brand/current /srv/', ['brand/acme/brand.json', 'brand/acme/.theme.json', 'brand/current']],
    ['a chain of links', 'COPY latest.json /srv/', ['brand/acme/brand.json', 'brand/current', 'latest.json']],
    ['a glob that matches a link', 'COPY live/them* /srv/', ['brand/acme/brand.json', 'brand/acme/.theme.json', 'brand/current', 'live/theme']],
    ['a glob under a link to a folder', 'COPY live/theme/br*.json /srv/', ['brand/acme/brand.json', 'brand/current', 'live/theme']],
  ])('takes the link and its target for %s', async (_name, line, files) => {
    const found = await read([line], '.', LINKS);
    expect([found.files.toSorted(), found.unread]).toEqual([files.toSorted(), []]);
  });

  it('counts a link from the build context', async () => {
    const found = await read(['COPY current/brand.json /srv/'], 'brand', LINKS);
    expect(found.files.toSorted()).toEqual(['brand/acme/brand.json', 'brand/current']);
  });

  it('takes the target of a boot file that is a link', async () => {
    const found = await read(['COPY . .'], '.', { 'env.toml': 'config/a.json' });
    expect(found.files.toSorted()).toEqual(['config/a.json', 'contracts/apps.json', 'env.toml', 'launchwright.config.ts']);
  });

  it.each(['outside.json', 'absolute.json'])('names the line of %s, a link that leaves the repository', async (path) => {
    const found = await read([`COPY ${path} env.toml /srv/`], '.', LINKS);
    expect(found.files.toSorted()).toEqual(['env.toml', path].toSorted());
    expect(found.unread).toEqual([`Dockerfile line 2 copies ${path}: its link leaves the repository, so the target is no input of the image tag`]);
  });

  it.each(['loop-a', 'deeper', 'dangling.json'])('stops at %s, a link with no target file, and names the line', async (path) => {
    expect((await read([`COPY ${path} /srv/`], '.', LINKS)).unread).toEqual([`Dockerfile line 2 copies ${path}: the commit holds no such file`]);
  });
});

describe('dockerfileInputs: a source with no file', () => {
  it('names each path and each glob that matches no file of the commit', async () => {
    const found = await read(['COPY brand/none.json env.toml ./', 'COPY fonts/*.ttf ./', 'COPY $LW_APP_PATH/none ./']);
    expect(found.files).toEqual(['env.toml']);
    expect(found.unread).toEqual([
      'Dockerfile line 2 copies brand/none.json: the commit holds no such file',
      'Dockerfile line 3 copies fonts/*.ttf: the commit holds no such file',
      'Dockerfile line 4 copies $LW_APP_PATH/none: the commit holds no such file',
    ]);
  });

  it('names no path in the form that may be absent', async () => {
    expect((await read(['COPY --parents env.toml .npmr[c] vendo[r] ./'])).unread).toEqual([]);
  });
});

describe('layerNotes', () => {
  it('reads what a glob matches at the commit', async () => {
    expect((await read(['COPY confi* ./', 'RUN npm ci'])).notes).toHaveLength(1);
    expect((await read(['COPY none* ./', 'RUN npm ci'])).notes).toEqual([]);
  });

  it('reads the app folder of a build arg and a link to a folder', async () => {
    expect((await read(['COPY $LW_APP_PATH ./', 'RUN npm ci'])).notes).toHaveLength(1);
    expect((await read(['COPY brand/current ./', 'RUN npm ci'], '.', LINKS)).notes).toHaveLength(1);
  });

  it('takes a named file of the app folder for no source', async () => {
    const files = { 'apps/api/.nvmrc': '22', 'apps/api/Makefile': 'all:' };
    const { notes } = await read(['COPY $LW_APP_PATH/.nvmrc ${LW_APP_PATH}/Makefile $LW_APP_PATH/src/main.mts ./', 'RUN npm ci'], '.', {}, files);
    expect(notes).toEqual([]);
  });

  it('names the file and the lines of an install after a source copy', async () => {
    const { notes } = await read(['COPY config ./config', 'RUN npm ci']);
    expect(notes).toEqual([expect.stringMatching(/^Dockerfile image\.layer-order: npm ci on line 3 runs after the COPY of config on line 2/)]);
  });

  it('reads a folder from the build context', async () => {
    expect((await read(['COPY acme ./', 'RUN npm ci'], 'brand')).notes).toHaveLength(1);
    expect((await read(['COPY README.md ./', 'RUN npm ci'])).notes).toEqual([]);
  });

  it('leaves out an allowed finding', async () => {
    expect((await read(['COPY . .', '# lw-allow image.layer-order: a tiny image', 'RUN npm ci'])).notes).toEqual([]);
  });
});
