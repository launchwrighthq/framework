import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/tag-chip.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/tag-chip.tsx';
import { tagTone } from '../../../src/services/tag-tone.mts';

describe.each(serverKits(solidCases, reactCases))('TagChip (%s kit)', (_kit, render) => {
  it('names the remove button after its tag', () => {
    const doc = render('tagChip');
    expect(one(doc, '.lw-tag-chip__label').textContent).toBe('retainer');
    expect(one(doc, 'button').getAttribute('aria-label')).toBe('Remove retainer');
  });

  it('takes the tone of its value, not of its label', () => {
    const tone = tagTone('vip');
    expect(one(render('buttons'), '.lw-tag-chip').className).toBe(`lw-tag-chip lw-tag-chip--${tone}`);
  });
});
