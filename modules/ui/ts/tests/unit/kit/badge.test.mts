import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/badge.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/badge.tsx';

describe.each(serverKits(solidCases, reactCases))('Badge (%s kit)', (_kit, render) => {
  it('keeps the look without a variant, and adds a class for a variant and the small size', () => {
    expect(one(render('plain'), 'span').className.trim()).toBe('lw-badge lw-badge--neutral');
    expect(one(render('soft'), 'span').className.trim()).toBe('lw-badge lw-badge--success lw-badge--soft lw-badge--sm');
  });
});
