import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The image stub of each app runtime that deploys, in the ci module. */
const STUBS = join(import.meta.dirname, '..', '..', '..', '..', 'ci', 'stubs', '@runtime');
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
    const images = [...readFileSync(join(STUBS, runtime, 'Dockerfile'), 'utf8').matchAll(/^(?:FROM |COPY --from=)(\S+)/gm)].map((m) => m[1] as string);
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) expect(image).toMatch(/:\d[\w.-]*$/);
  });
});
