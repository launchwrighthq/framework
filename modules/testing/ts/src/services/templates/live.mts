import type { TierTemplate } from './template.mts';

/** The `live` tier: one real provider sandbox, collected only with `lw test --live <provider>`. */
export const liveTemplate: TierTemplate = {
  tier: 'live',
  when: 'One real provider sandbox, named per test; it runs only with lw test --live <provider>, and --record writes the recorded HTTP.',
  ts: {
    path: 'tests/live/{{mirror}}{{suffix}}',
    header: '',
    imports: ["import { live } from '@launchwrighthq/testing';", "import { expect, it } from 'vitest';"],
    head: '',
    block: [
      "live('{{provider}}')('{{subject}}', () => {",
      "  it('reaches the {{provider}} sandbox with {{subject}}', () => {",
      "    expect({{actual}}).toEqual({ result: 'replace with one answer of the {{provider}} sandbox' });",
      '  });',
      '});',
    ].join('\n'),
    once: false,
  },
  py: {
    path: 'tests/live/{{mirrorDir}}test_{{stem}}.py',
    header: '"""Live tests of {{module}} against the {{provider}} sandbox."""',
    imports: ['from launchwright.testing import live'],
    head: '',
    block: [
      '@live("{{provider}}")',
      'def test_reaches_the_{{providerSnake}}_sandbox_with_{{snake}}() -> None:',
      '    assert {"{{subject}}": {{subject}}} == {"result": "replace with one answer of the {{provider}} sandbox"}',
    ].join('\n'),
    once: false,
  },
};
