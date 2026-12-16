import { describe, expect, it } from 'vitest';
import { isGuidePath } from '../../../docs/frontmatter.mts';

describe('isGuidePath', () => {
  it('takes a hand-written page of a guide folder', () => {
    expect(isGuidePath('docs/site/clients-ui/ui-kit.md')).toBe(true);
  });

  it.each(['reference/cli.md', 'components/react/controls/button.md', 'examples/index.md'])('leaves out the generated page %s', (page) => {
    expect(isGuidePath(`docs/site/${page}`)).toBe(false);
  });
});
