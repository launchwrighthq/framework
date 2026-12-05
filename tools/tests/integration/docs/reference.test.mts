// The committed reference pages match the generator output. Integration tier: loadCommandSpecs
// loads the playground and runs uv for the Python commands.
//   pnpm lw-test tools/tests/integration/docs/reference.test.mts
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generate, writeOrCheck } from '../../../docs/generate.mts';
import { referenceInputs } from '../../../docs/main.mts';

const ROOT = resolve(fileURLToPath(import.meta.url), '../../../../..');
const OUT_DIR = join(ROOT, 'docs/site/reference');

describe('docs reference', () => {
  it('matches the generator output', async () => {
    const out = await generate(await referenceInputs(ROOT, OUT_DIR));
    expect(out.errors).toEqual([]);
    expect(writeOrCheck(out.files, OUT_DIR, true).changed).toEqual([]);
  });
});
