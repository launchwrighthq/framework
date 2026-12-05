import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkRecordId, parseRunRecord, type RunRecord } from '../../../src/services/record.mts';
import { decodeRecordLine, encodeRecordLine } from '../../../src/services/report.mts';
import { saveRecord } from '../../../src/services/run.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';
import { scenarioRecord } from '../../../src/testing/contract.mts';

describe('run record checks', () => {
  it('refuses an id that leaves the records folder', () => {
    const refused = ['../../escape', '..', 'a/b', '.hidden', '', 'a..b', 'x'.repeat(129)].filter((id) => {
      try {
        checkRecordId(id);
        return false;
      } catch (err) {
        return (err as { code?: string }).code === 'testing.record';
      }
    });
    expect(refused).toHaveLength(7);
    expect(checkRecordId('2026-11-11T10-00-00-000Z')).toBe('2026-11-11T10-00-00-000Z');
  });

  it('refuses a record line whose id leaves the folder', () => {
    const line = encodeRecordLine({ ...scenarioRecord('green'), id: '../../escape' });
    expect(() => decodeRecordLine(line)).toThrow(expect.objectContaining({ code: 'testing.record' }));
  });

  it('refuses fields that are no strings or are too long', () => {
    expect(() => parseRunRecord({ ...scenarioRecord('green'), machine: 7 })).toThrow(expect.objectContaining({ code: 'testing.record' }));
    expect(() => parseRunRecord({ ...scenarioRecord('green'), warnings: ['x'.repeat(70_000)] })).toThrow(expect.objectContaining({ code: 'testing.record' }));
    expect(() => parseRunRecord({ ...scenarioRecord('green'), target: 'local\u001b[2J' })).toThrow(expect.objectContaining({ code: 'testing.record' }));
    expect(parseRunRecord(scenarioRecord('red'))).toEqual(scenarioRecord('red'));
  });

  it('refuses a file path that is absolute, climbs or holds a control character', () => {
    const green = scenarioRecord('green');
    const withPath = (path: string) => ({ ...green, files: [{ ...(green.files[0] as RunRecord['files'][number]), path }] });
    const paths = ['/etc/passwd', '../../outside.test.mts', 'modules/a/../../../x.test.mts', 'modules/a\u0007.test.mts', 'C:\\x.test.mts'];
    const accepted = paths.filter((path) => {
      try {
        parseRunRecord(withPath(path));
        return true;
      } catch (err) {
        return (err as { code?: string }).code !== 'testing.record';
      }
    });
    expect(accepted).toEqual([]);
    expect(() => parseRunRecord({ ...green, plan: { ...green.plan, files: ['../../x.test.mts'] } })).toThrow(expect.objectContaining({ code: 'testing.record' }));
  });

  it('replaces the control characters of a free text', () => {
    const green = scenarioRecord('green');
    const parsed = parseRunRecord({ ...green, warnings: ['red\u001b[2J screen'], plan: { ...green.plan, reason: 'a\u0000b' } });
    expect(parsed.warnings).toEqual(['red\uFFFD[2J screen']);
    expect(parsed.plan.reason).toBe('a\uFFFDb');
  });

  it('saves a record with a normal id and refuses an escaping id', async () => {
    const root = await tmpDir();
    await saveRecord(join(root, 'project'), scenarioRecord('green'));
    expect(await readdir(join(root, 'project', '.lw', 'test-runs'))).toEqual(['2026-01-01T00-00-00-000Z.json']);
    await expect(saveRecord(join(root, 'project'), { ...scenarioRecord('green'), id: '../../escape' })).rejects.toMatchObject({ code: 'testing.record' });
    expect(existsSync(join(root, 'escape.json'))).toBe(false);
    expect(existsSync(join(root, 'project', 'escape.json'))).toBe(false);
  });
});
