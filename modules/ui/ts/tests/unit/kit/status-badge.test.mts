import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/status-badge.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/status-badge.tsx';

describe.each(serverKits(solidCases, reactCases))('StatusBadge (%s kit)', (_kit, render) => {
  it('is a dot and a word, and a pill only with a variant', () => {
    expect(one(render('plain'), '[data-tone]').className).toBe('lw-status-badge lw-status-badge--error');
    const pill = one(render('pill'), '[data-tone]');
    expect(pill.className).toBe('lw-status-badge lw-status-badge--success lw-status-badge--pill lw-status-badge--soft');
    expect(one(pill.ownerDocument, '.lw-status-badge__dot').getAttribute('aria-hidden')).toBe('true');
  });
});
