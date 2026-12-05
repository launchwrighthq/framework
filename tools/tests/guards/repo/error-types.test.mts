// Server code throws only LaunchwrightError, and the codes of gpu start with gpu. The shared-helpers
// guard covers the `(err as Error).message` read.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { errorTypeFindings, formatFinding } from '../../../repo/error-types.mts';
import { ROOT } from '../../../repo/framework-config.mts';

const PLANTED = join(ROOT, 'tools', 'fixtures', 'error-types', 'planted');

describe('errorTypeFindings', () => {
  it('finds each planted plain throw and gpu code, and skips browser, testing and generated text', () => {
    expect(errorTypeFindings(PLANTED).map(formatFinding)).toEqual([
      'modules/demo/ts/src/services/plain.mts:5 throws Error',
      'modules/demo/ts/src/services/plain.mts:6 throws TypeError',
      'modules/gpu/ts/src/services/codes.mts:4 code dev.fleet.plan without the gpu. prefix',
      'modules/gpu/py/src/launchwright/gpu/services/codes.py:7 code dev.fleet.images without the gpu. prefix',
    ]);
  });

  it('finds no plain throw in server code and no gpu code without the prefix in the tree', () => {
    expect(errorTypeFindings(ROOT).map((f) => `${formatFinding(f)}; throw a LaunchwrightError with a code`)).toEqual([]);
  });
});
