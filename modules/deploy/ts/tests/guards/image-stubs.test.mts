import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyPattern, dockerLayerFindings } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';

const REPO = join(import.meta.dirname, '..', '..', '..', '..', '..');
/** The image stub of each app runtime that deploys, in the ci module. */
const STUBS = join(REPO, 'modules', 'ci', 'stubs', '@runtime');
const STAMP_ARGS = ['LW_VERSION', 'LW_RELEASE', 'LW_COMMIT', 'LW_BUILT_AT'];

describe('the image stub of each app runtime', () => {
  it.each(['node', 'python'])('the %s stub takes LW_APP_PATH and sets each stamp build arg as ENV', (runtime) => {
    const text = readFileSync(join(STUBS, runtime, 'Dockerfile'), 'utf8');
    for (const name of [...STAMP_ARGS, 'LW_APP_PATH']) {
      expect(text).toMatch(new RegExp(`^ARG ${name}$`, 'm'));
      expect(text).toMatch(new RegExp(`^ENV .*\\b${name}=\\$${name}\\b`, 'm'));
    }
  });

  it.each(['node', 'python'])('the %s stub pins every base image by a version tag', (runtime) => {
    const text = readFileSync(join(STUBS, runtime, 'Dockerfile'), 'utf8');
    const stages = [...text.matchAll(/^FROM \S+ AS (\S+)$/gm)].map((m) => m[1]);
    const images = [...text.matchAll(/^(?:FROM |COPY --from=)(\S+)/gm)].map((m) => m[1] as string).filter((image) => !stages.includes(image));
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) expect(image).toMatch(/:\d[\w.-]*$/);
  });
});

describe('the layer order of each image file of the framework', () => {
  const folders = ['apps', 'apps/api', 'packages', 'packages/db', 'vendor', 'patches', 'contracts'];
  const files = ['package.json', 'package-lock.json', 'pyproject.toml', 'uv.lock', '.npmrc', '.python-version', 'apps/api/package.json', 'apps/api/main.mts', 'packages/db/pyproject.toml'];
  const context = [...folders.map((path) => ({ path, folder: true })), ...files.map((path) => ({ path, folder: false }))];
  const matches = (source: string) => context.filter(({ path }) => path === source || copyPattern(source)?.test(path) === true);

  it.each(['modules/ci/stubs/@runtime/node/Dockerfile', 'modules/ci/stubs/@runtime/python/Dockerfile', 'modules/ci/stubs/apps/api/Dockerfile', 'playground/apps/api/Dockerfile'])(
    'installs the dependencies before the source and sets the stamp last in %s',
    (file) => {
      const text = readFileSync(join(REPO, file), 'utf8');
      expect(dockerLayerFindings(text, { matches })).toEqual([]);
      expect(text).toMatch(/^COPY --exclude=vendor \. \.$/m);
      const lastLayer = Math.max(text.lastIndexOf('\nRUN '), text.lastIndexOf('\nCOPY '));
      expect(text.indexOf('\nARG LW_VERSION\n')).toBeGreaterThan(lastLayer);
    },
  );

  it.each(['modules/ci/stubs/@runtime/node/Dockerfile', 'modules/ci/stubs/apps/api/Dockerfile', 'playground/apps/api/Dockerfile'])(
    'links the commands of the workspaces after the source copy, with no second run of an install script, in %s',
    (file) => {
      expect(readFileSync(join(REPO, file), 'utf8')).toMatch(/^COPY --exclude=vendor \. \.\n(?:#.*\n)*RUN npm rebuild --ignore-scripts --script-shell=\/bin\/true$/m);
    },
  );

  it.each(['modules/ci/stubs/@runtime/node/Dockerfile', 'modules/ci/stubs/apps/api/Dockerfile', 'playground/apps/api/Dockerfile'])(
    'gives the patches of the project to the install, because a patch tool passes with no folder, in %s',
    (file) => {
      expect(readFileSync(join(REPO, file), 'utf8')).toMatch(/^COPY --parents package\.json .* vendo\[r\] patche\[s\] \.\/$/m);
    },
  );

  it.each(['modules/ci/stubs/.github/workflows/images.yml', 'playground/.github/workflows/images.yml'])('%s builds with the shared layer cache', (file) => {
    const text = readFileSync(join(REPO, file), 'utf8');
    for (const flag of ['--tag "$image:buildcache"', '--cache-from "type=registry,ref=$image:buildcache"', '--cache-to type=inline']) expect(text).toContain(`            ${flag} \\\n`);
  });
});
