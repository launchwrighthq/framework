// Every module has a guide page, and every guide page names its sources.
import { describe, expect, it } from 'vitest';
import { trackedFiles } from '../../../docs/git.mts';
import { listModules } from '../../../docs/sources.mts';
import { staleReport } from '../../../docs/stale.mts';
import { ROOT } from '../../../repo/framework-config.mts';

describe('docs coverage', () => {
  const report = staleReport(ROOT, trackedFiles(ROOT), listModules(ROOT));

  it('covers every module with a guide page', () => {
    expect(report.uncovered).toEqual([]);
  });

  it('marks every guide page with sources', () => {
    expect(report.unmarked).toEqual([]);
  });
});
