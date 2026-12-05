import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyBaseline, BASELINE } from '../../../../src/services/domains/baseline.mts';
import { writeTree } from '../../../support/file-tree.mts';
import type { DomainFinding } from '../../../../src/services/domains/types.mts';

const OLD: DomainFinding = { file: 'apps/api/src/lib/use.mts', rule: 'domain.internal', target: 'apps/api/src/modules/notes/services/list.mts', message: 'old' };
const NEW: DomainFinding = { file: 'apps/api/src/main.mts', rule: 'domain.internal', target: 'apps/api/src/modules/notes/services/list.mts', message: 'new' };
const CLASH: DomainFinding = { file: 'packages/core/src/modules/notes/domain.toml', rule: 'domain.manifest', message: 'no target' };
const WARNING: DomainFinding = { file: 'packages/db/src/schema/audit.mts', rule: 'domain.table.owner', level: 'warning', target: 'audit', message: 'warn' };

describe('applyBaseline', () => {
  it('writes the failing findings, sorted, and keeps only the warnings', async () => {
    const root = await writeTree({});
    expect(await applyBaseline(root, [OLD, WARNING, CLASH], true)).toEqual({ findings: [WARNING], accepted: 2 });
    expect(JSON.parse(await readFile(join(root, BASELINE), 'utf8'))).toEqual([
      { rule: 'domain.internal', file: OLD.file, target: OLD.target },
      { rule: 'domain.manifest', file: CLASH.file, target: CLASH.message },
    ]);
  });

  it('writes no file for a project with no finding and no baseline', async () => {
    const root = await writeTree({ 'launchwright.config.ts': '' });
    expect(await applyBaseline(root, [WARNING], true)).toEqual({ findings: [WARNING], accepted: 0 });
    await expect(readFile(join(root, BASELINE), 'utf8')).rejects.toThrow(/ENOENT/);
  });

  it('accepts a listed finding and reports a new one', async () => {
    const root = await writeTree({});
    await applyBaseline(root, [OLD, CLASH], true);
    expect(await applyBaseline(root, [OLD, CLASH], false)).toEqual({ findings: [], accepted: 2 });
    expect(await applyBaseline(root, [OLD, CLASH, NEW], false)).toEqual({ findings: [NEW], accepted: 2 });
  });

  it('reports a second manifest error in a file whose first error the baseline lists', async () => {
    const root = await writeTree({});
    await applyBaseline(root, [CLASH], true);
    const second: DomainFinding = { ...CLASH, message: 'key team is unknown' };
    expect(await applyBaseline(root, [CLASH, second], false)).toEqual({ findings: [second], accepted: 1 });
  });

  it('fails an entry that matches no finding as stale', async () => {
    const root = await writeTree({});
    await applyBaseline(root, [OLD], true);
    expect(await applyBaseline(root, [], false)).toEqual({
      findings: [
        {
          file: BASELINE,
          rule: 'domain.baseline.stale',
          target: JSON.stringify([OLD.rule, OLD.file, OLD.target]),
          message: `entry domain.internal on ${OLD.file} (${OLD.target}) matches no finding; run lw check --baseline to remove it`,
        },
      ],
      accepted: 0,
    });
  });

  it('refuses a baseline file that is not a list of entries', async () => {
    const root = await writeTree({ [BASELINE]: '{ "rule": "x" }\n' });
    await expect(applyBaseline(root, [], false)).rejects.toThrow(`${BASELINE} must be a list of { rule, file, target } entries`);
  });
});
