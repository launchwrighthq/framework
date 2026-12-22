import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/spinner.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/spinner.tsx';

describe.each(serverKits(solidCases, reactCases))('Spinner (%s kit)', (_kit, render) => {
  it('takes its size as a class and keeps the default without one', () => {
    expect(one(render('small'), '[role="status"]').className).toBe('lw-spinner lw-spinner--sm');
    expect(one(render('medium'), '[aria-label="Loading"]').className).toBe('lw-spinner');
  });
});
