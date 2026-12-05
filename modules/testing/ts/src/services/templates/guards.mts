import type { TierTemplate } from './template.mts';

/** The `guards` tier: checks of source text, manifests and lockfiles. It runs no product code. */
export const guardsTemplate: TierTemplate = {
  tier: 'guards',
  when: 'A rule about the source text, a manifest or a lockfile, such as a layout, a boundary or a shape; the only tier that reads source files.',
  ts: {
    path: 'tests/guards/{{stem}}.test.mts',
    header: '',
    imports: ["import { readFileSync } from 'node:fs';", "import { describe, expect, it } from 'vitest';"],
    head: "const SOURCE = new URL('{{source}}', import.meta.url);",
    block: [
      "describe('{{stem}} source', () => {",
      "  it('holds the text that this guard checks', () => {",
      "    expect(readFileSync(SOURCE, 'utf8')).toContain('replace with the text that the source must hold');",
      '  });',
      '});',
    ].join('\n'),
    once: true,
  },
  py: {
    path: 'tests/guards/test_{{stem}}.py',
    header: '"""Guards of the source text of {{stem}}."""',
    imports: ['from pathlib import Path'],
    head: 'SOURCE = Path(__file__).resolve().parents[2] / "{{source}}"',
    block: ['def test_holds_the_text_that_this_guard_checks() -> None:', '    assert "replace with the text that the source must hold" in SOURCE.read_text("utf-8")'].join('\n'),
    once: true,
  },
};
