import { describe, expect, it } from 'vitest';
import { FakeStep, stepLine } from '../../../src/index.mts';
import { endSummary, stepTexts } from '../../../src/services/step-lines.mts';

const plain = (text: string): string => text;

describe('stepLine', () => {
  it('prints a start line with no duration', () => {
    expect(stepLine('migrate', 'started', null, 'Database migration')).toBe(`${'migrate'.padEnd(12)} ${'started'.padEnd(9)} ${''.padStart(7)} Database migration`);
  });
});

describe('stepTexts', () => {
  it('takes the step name as the title and the start text when the entry and the kind give none', () => {
    expect(stepTexts({ kind: 'fake', name: 'seed', settings: {} }, new FakeStep(), plain)).toEqual({ title: 'seed', start: 'seed' });
  });
});

describe('endSummary', () => {
  const texts = { title: 'Database migration', start: 'Database migration', done: 'Database migration success' };

  it.each([
    ['changed', '3 applied', undefined, 'Database migration success'],
    ['unchanged', 'no pending migrations', undefined, 'Database migration: no pending migrations'],
    ['planned', undefined, undefined, 'Database migration'],
    ['failed', undefined, 'db.migrate: exit 1', 'Database migration failed: db.migrate: exit 1'],
  ] as const)('ends a %s step with its line text', (state, summary, error, line) => {
    expect(endSummary(texts, state, summary, error)).toBe(line);
  });

  it('ends a changed step without a done text with the title and summary', () => {
    expect(endSummary({ title: 'Releasing', start: 'Releasing' }, 'changed', 'node-1 updated')).toBe('Releasing: node-1 updated');
  });
});
