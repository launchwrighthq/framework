import { describe, expect, it } from 'vitest';
import { listLine } from '../../../src/commands/lab-list.mts';
import type { ExperimentSummary } from '../../../src/services/experiments.mts';

function row(overrides: Partial<ExperimentSummary> = {}): ExperimentSummary {
  return { slug: 'pricing', title: 'Pricing', type: 'ui', status: 'open', question: 'Q?', variants: [], answers: 0, spentUsd: null, lastChange: null, ...overrides };
}

describe('listLine', () => {
  it('prints the status, the type, the slug and the title', () => {
    expect(listLine(row())).toBe(`open     ui      ${'pricing'.padEnd(28)} Pricing`);
  });

  it('adds the badges, the answer count and the USD spent', () => {
    const line = listLine(row({ custom: { page: 'index.html', reason: 'adopted' }, extend: { reason: 'a price slider' }, answers: 3, spentUsd: 0.0125 }));
    expect(line.endsWith('Pricing [custom] [extended] 3 answers USD 0.0125')).toBe(true);
  });

  it('prints a dash for a missing status and type and names the fault', () => {
    expect(listLine(row({ status: null, type: null, fault: 'meta.json: status is invalid' }))).toBe(`-        -       ${'pricing'.padEnd(28)} Pricing fault: meta.json: status is invalid`);
  });
});
