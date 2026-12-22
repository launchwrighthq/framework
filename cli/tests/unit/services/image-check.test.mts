import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectFindings, reportProject } from '../../../src/commands/check.mts';
import { checkImageLayers } from '../../../src/services/image-check.mts';
import { writeTree } from '../../support/file-tree.mts';

const CONFIG = `export default {
  apps: {
    api: { runtime: 'node', path: 'apps/api' },
    ai: { runtime: 'python', path: './services/ai/' },
    client: { runtime: 'web', path: 'apps/client', servedBy: 'api' },
  },
};
`;
const NODE_WRONG = 'FROM node:22-slim\nCOPY . .\nRUN npm ci\n';
const NODE_RIGHT = 'FROM node:22-slim\nCOPY package.json package-lock.json ./\nRUN npm ci\nCOPY . .\n';
const PYTHON_STAMP = 'FROM python:3.13\nCOPY pyproject.toml uv.lock ./\nARG LW_COMMIT\nRUN uv sync --frozen\n';

/** An `images` step of environment `name` with the settings `body`. */
const images = (body: string, name = 'production'): string =>
  [`[[environments.${name}.steps]]`, 'kind = "images"', body, ''].join('\n');

/** The findings of a project with `files`, each as `<file> <rule>`. */
async function keys(files: Record<string, string>): Promise<string[]> {
  const { findings } = await checkImageLayers(await writeTree({ 'launchwright.config.ts': CONFIG, ...files }));
  return findings.map((f) => `${f.file} ${f.rule}`).sort();
}

describe('checkImageLayers', () => {
  it('reads the Dockerfile of each node and python app and names the lines and the fix', async () => {
    const root = await writeTree({
      'launchwright.config.ts': CONFIG,
      'apps/api/Dockerfile': NODE_WRONG,
      'services/ai/Dockerfile': PYTHON_STAMP,
      'apps/client/Dockerfile': NODE_WRONG,
    });
    expect(await checkImageLayers(root)).toEqual({
      findings: [
        { file: 'apps/api/Dockerfile', rule: 'image.layer-order', message: expect.stringMatching(/npm ci on line 3 .*line 2, .*: copy only the manifests/) },
        { file: 'services/ai/Dockerfile', rule: 'image.stamp-order', message: expect.stringMatching(/uv sync on line 4 .*line 3, .*: move the LW_\* build args/) },
      ],
      allowances: [],
    });
  });

  it('gives no finding for a missing Dockerfile, a missing environments file or the right order', async () => {
    expect(await keys({ 'apps/api/Dockerfile': NODE_RIGHT })).toEqual([]);
  });

  it('reads the default apps of a config with no section apps', async () => {
    expect(await keys({ 'launchwright.config.ts': 'export default {};\n', 'apps/api/Dockerfile': NODE_WRONG })).toEqual(['apps/api/Dockerfile image.layer-order']);
  });

  it('judges a glob by the files of the context', async () => {
    const glob = (source: string): string => `FROM node:22-slim\nCOPY ${source} ./\nRUN npm ci\n`;
    const files = { 'package.json': '{}', 'src/index.ts': '', 'patches/a.patch': '', 'node_modules/kit/index.ts': '' };
    expect(await keys({ ...files, 'apps/api/Dockerfile': glob('package* patches') })).toEqual([]);
    expect(await keys({ ...files, 'packages/db/index.ts': '', 'apps/api/Dockerfile': glob('package*') })).toEqual(['apps/api/Dockerfile image.layer-order']);
    expect(await keys({ ...files, 'apps/api/Dockerfile': glob('--parents package.json **/*.ts') })).toEqual(['apps/api/Dockerfile image.layer-order']);
    expect(await keys({ 'node_modules/kit/index.js': '', 'apps/api/Dockerfile': glob('**/*.js') })).toEqual([]);
  });

  it('reads a source copy under an ignore file that allows only some paths', async () => {
    const files = { 'package.json': '{}', 'apps/api/src/m.ts': '', '.dockerignore': '*\n!package.json\n!apps/api/src\n' };
    expect(await keys({ ...files, 'apps/api/Dockerfile': 'FROM node:22-slim\nCOPY apps ./apps\nRUN npm ci\n' })).toEqual(['apps/api/Dockerfile image.layer-order']);
  });

  it('reads the app folder of a build arg, for each app that shares a file and for an extra image', async () => {
    const copy = (source: string): string => `FROM node:22-slim\nCOPY $LW_APP_PATH/${source} ./\nRUN npm ci\n`;
    const files = { 'apps/api/.nvmrc': '', 'apps/api/Makefile': '', 'services/ai/src/m.py': '' };
    expect(await keys({ ...files, 'apps/api/Dockerfile': copy('.nvmrc'), 'services/ai/Dockerfile': copy('Makefile') })).toEqual([]);
    expect(await keys({ ...files, 'services/ai/Dockerfile': copy('src') })).toEqual(['services/ai/Dockerfile image.layer-order']);
    const shared = images('build = { api = { dockerfile = "Dockerfile" }, ai = { dockerfile = "Dockerfile" } }');
    expect(await keys({ ...files, Dockerfile: copy('src'), 'deploy/environments.toml': shared })).toEqual(['Dockerfile image.layer-order']);
    const extra = images('extra = { site = { dockerfile = "Dockerfile" } }');
    expect(await keys({ Makefile: '', Dockerfile: copy('Makefile'), 'deploy/environments.toml': extra })).toEqual([]);
  });

  it('reads the file of a build entry and the default file of the app', async () => {
    const toml = images('build = { api = { dockerfile = "Dockerfile.backend" } }');
    const files = { 'Dockerfile.backend': NODE_WRONG, 'deploy/environments.toml': toml };
    expect(await keys({ ...files, 'apps/api/Dockerfile': NODE_WRONG })).toEqual(['Dockerfile.backend image.layer-order', 'apps/api/Dockerfile image.layer-order']);
    expect(await keys(files)).toEqual(['Dockerfile.backend image.layer-order']);
  });

  it('reads the default file against the project root when a build entry names another file and context', async () => {
    const toml = images('build = { api = { dockerfile = "api/Dockerfile", context = "api" } }');
    const files = { 'api/Dockerfile': NODE_RIGHT, 'apps/api/Dockerfile': 'FROM node:22-slim\nCOPY lib ./lib\nRUN npm ci\n', 'lib/index.mjs': '' };
    expect(await keys({ ...files, 'deploy/environments.toml': toml })).toEqual(['apps/api/Dockerfile image.layer-order']);
  });

  it('reads the default file against the context of a build entry that names no file', async () => {
    const files = { 'apps/api/Dockerfile': 'FROM node:22-slim\nCOPY lib ./lib\nRUN npm ci\n', 'apps/api/lib/index.mjs': '' };
    expect(await keys(files)).toEqual([]);
    expect(await keys({ ...files, 'deploy/environments.toml': images('build = { api = { context = "apps/api" } }') })).toEqual(['apps/api/Dockerfile image.layer-order']);
  });

  it('reads the file of an extra image against its context, once for two environments', async () => {
    const extra = 'extra = { site = { dockerfile = "site/Dockerfile", context = "site" } }';
    const files = { 'site/Dockerfile': 'FROM node:22-slim\nCOPY pages ./pages\nRUN npm ci\n', 'site/pages/index.html': '' };
    expect(await keys({ ...files, 'deploy/environments.toml': images(extra) + images(extra, 'staging') })).toEqual(['site/Dockerfile image.layer-order']);
  });

  it('reads no file of another step kind', async () => {
    const toml = images('extra = { site = { dockerfile = "site/Dockerfile" } }').replace('"images"', '"fake"');
    expect(await keys({ 'site/Dockerfile': NODE_WRONG, 'deploy/environments.toml': toml })).toEqual([]);
  });

  it('skips a Dockerfile, a context and an app folder outside the project', async () => {
    const parent = await writeTree({
      Dockerfile: NODE_WRONG,
      'other/Dockerfile': NODE_WRONG,
      'project/site/Dockerfile': NODE_WRONG,
      'project/launchwright.config.ts': "export default { apps: { api: { runtime: 'node', path: '../other' } } };\n",
      'project/deploy/environments.toml': images('extra = { up = { dockerfile = "../Dockerfile" }, site = { dockerfile = "site/Dockerfile", context = ".." } }'),
    });
    expect(await checkImageLayers(join(parent, 'project'))).toEqual({ findings: [], allowances: [] });
  });

  it('throws an error that names a broken environments file', async () => {
    const root = await writeTree({ 'launchwright.config.ts': CONFIG, 'deploy/environments.toml': '[environments\n' });
    await expect(checkImageLayers(root)).rejects.toThrow(/environments\.toml is not valid TOML/);
  });
});

describe('lw check on image layers', () => {
  /** The wrong order with an `lw-allow` comment above the install. */
  const allowed = (reason: string): string => NODE_WRONG.replace('RUN', `# lw-allow image.layer-order:${reason}\nRUN`);

  /** The exit code of `lw check` and its lines that name an image rule. */
  async function report(dockerfile: string): Promise<{ code: number; lines: string[] }> {
    const root = await writeTree({ 'launchwright.config.ts': 'export default {};\n', VERSION: '0.1.0\n', 'apps/api/Dockerfile': dockerfile });
    const lines: string[] = [];
    const code = await reportProject(root, (line) => lines.push(line), { branch: null });
    return { code, lines: lines.filter((l) => l.includes('image.')) };
  }

  it('passes the right order', async () => {
    expect(await report(NODE_RIGHT)).toEqual({ code: 0, lines: [] });
  });

  it('exits 1 and prints the finding', async () => {
    expect(await report(NODE_WRONG)).toEqual({ code: 1, lines: [expect.stringMatching(/apps\/api\/Dockerfile.*image\.layer-order.*line 3/)] });
  });

  it('exits 0 and prints the allowance of a finding with a reason', async () => {
    expect(await report(allowed(' the build runs once a year'))).toEqual({ code: 0, lines: ['apps/api/Dockerfile:4 image.layer-order allowed: the build runs once a year'] });
  });

  it('keeps the finding of an allowance with no reason', async () => {
    expect(await report(allowed(''))).toEqual({ code: 1, lines: [expect.stringMatching(/apps\/api\/Dockerfile.*image\.layer-order.*line 4/)] });
  });

  it('leaves out the findings and the allowances of a folder in check.ignore', async () => {
    const root = await writeTree({
      'launchwright.config.ts': "export default { check: { ignore: ['deploy/images'] } };\n",
      'deploy/images/a.Dockerfile': NODE_WRONG,
      'deploy/images/b.Dockerfile': allowed(' a fixed image'),
      'deploy/environments.toml': images('extra = { a = { dockerfile = "deploy/images/a.Dockerfile" }, b = { dockerfile = "deploy/images/b.Dockerfile" } }'),
    });
    expect(await projectFindings(root)).toEqual({ findings: [], allowances: [] });
  });
});
