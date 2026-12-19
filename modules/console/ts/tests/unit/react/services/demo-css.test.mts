import { describe, expect, it } from 'vitest';
import { DEMO_CSS } from '../../../../src/react/services/demo-css.mts';

function rule(selector: string): string {
  const line = DEMO_CSS.split('\n').find((l) => l.startsWith(`${selector} {`));
  if (line === undefined) throw new Error(`DEMO_CSS has no rule for ${selector}`);
  return line;
}

describe('DEMO_CSS', () => {
  it('keeps the focus ring of a full-width control whole inside a scrolling stage', () => {
    // The kit focus ring reaches 4 px past the control, and a scroll box clips at its padding edge.
    const stage = rule('.lw-console-elements-stage');
    expect(stage).toContain('overflow: auto');
    expect(stage).toContain('padding: 4px');
    expect(stage).toContain('margin: -4px');
  });
});
