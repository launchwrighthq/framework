import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUDIT_HINTS, HINT_IDS, hintOf, LIGHTHOUSE_VERSION } from '../../../src/index.mts';
import { recordedReport } from '../../support/reports.mts';

describe('hintOf', () => {
  it('maps every audit id of the recorded Lighthouse report to a hint id', () => {
    const report = recordedReport();
    expect(Object.keys(report.audits).filter((id) => hintOf(id) === undefined)).toEqual([]);
  });

  it('gives each performance audit a fix family and each other audit report-only', () => {
    const report = recordedReport();
    const perf = new Set((report.categories.performance?.auditRefs ?? []).map((r) => r.id));
    const wrong = Object.keys(report.audits).filter((id) => (perf.has(id) ? hintOf(id) === 'report-only' : hintOf(id) !== 'report-only'));
    expect(wrong).toEqual([]);
  });

  it('returns undefined for an audit that the catalogue does not know', () => {
    expect(hintOf('no-such-audit')).toBeUndefined();
    expect(hintOf('toString')).toBeUndefined();
  });

  it('uses only the declared hint ids and holds no audit beyond the recorded report', () => {
    const report = recordedReport();
    expect(Object.values(AUDIT_HINTS).filter((h) => !(HINT_IDS as readonly string[]).includes(h))).toEqual([]);
    expect(Object.keys(AUDIT_HINTS).filter((id) => !(id in report.audits))).toEqual([]);
  });
});

describe('LIGHTHOUSE_VERSION', () => {
  it('equals the version of the recorded report and of the lighthouse dependency', () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(recordedReport().lighthouseVersion).toBe(LIGHTHOUSE_VERSION);
    expect(pkg.dependencies.lighthouse).toBe(LIGHTHOUSE_VERSION);
  });
});
