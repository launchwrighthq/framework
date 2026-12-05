import type { TierTemplate } from './template.mts';

/** One failing test per export, to fill with one behaviour each. The `integration` tier shares it. */
export const BEHAVIOUR_BLOCK = {
  ts: [
    "describe('{{subject}}', () => {",
    "  it('states one behaviour of {{subject}}', () => {",
    "{{arrange}}    expect({{actual}}).toEqual({ result: 'replace with one behaviour of {{subject}}' });",
    '  });',
    '});',
  ].join('\n'),
  py: ['def test_states_one_behaviour_of_{{snake}}() -> None:', '    assert {"{{subject}}": {{subject}}} == {"result": "replace with one behaviour of {{subject}}"}'].join('\n'),
};

/** The `unit` tier. */
export const unitTemplate: TierTemplate = {
  tier: 'unit',
  when: 'The code under test with fakes, fakeClock, tmpDir and PGlite; no child process, no real service, no socket beyond loopback.',
  ts: { path: 'tests/unit/{{mirror}}{{suffix}}', header: '', imports: ["import { describe, expect, it } from 'vitest';"], head: '', block: BEHAVIOUR_BLOCK.ts, once: false },
  py: { path: 'tests/unit/{{mirrorDir}}test_{{stem}}.py', header: '"""Tests of {{module}}."""', imports: [], head: '', block: BEHAVIOUR_BLOCK.py, once: false },
};
