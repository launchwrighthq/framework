import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/avatar.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/avatar.tsx';

describe.each(serverKits(solidCases, reactCases))('Avatar image (%s kit)', (_kit, render) => {
  it('sets the referrer policy before the source, so the first request obeys it', () => {
    const names = one(render('image'), 'img').getAttributeNames();
    expect(names.indexOf('referrerpolicy')).toBeGreaterThan(-1);
    expect(names.indexOf('referrerpolicy')).toBeLessThan(names.indexOf('src'));
  });
});
