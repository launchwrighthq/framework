// The Python package of a module holds only the files of the module layout at its top, and only
// the kernel keeps other files there. `lw module check` reports the
// rest as layout.file; this guard proves it on a planted fixture.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkModule } from '../../../../cli/src/commands/module-check.mts';
import { ROOT } from '../../../repo/framework-config.mts';

const MODULES = join(ROOT, 'tools', 'fixtures', 'module-check', 'modules');

describe('checkModule', () => {
  it('reports a top-level Python file outside the allow list as layout.file', async () => {
    const findings = await checkModule(join(MODULES, 'planted'));
    expect(findings.map((f) => `${f.file} ${f.rule}`)).toEqual(['py/src/launchwright/planted/helpers.py layout.file']);
  });

  it('keeps every top-level Python file of the kernel', async () => {
    expect(await checkModule(join(MODULES, 'kernel'))).toEqual([]);
  });
});
