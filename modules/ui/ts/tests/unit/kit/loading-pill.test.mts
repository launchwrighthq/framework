import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/loading-pill.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/loading-pill.tsx';

describe.each(serverKits(solidCases, reactCases))('LoadingPill (%s kit)', (_kit, render) => {
  it('is one status with the label as its name', () => {
    const doc = render('loadingPill');
    expect(one(doc, '[role="status"]').getAttribute('aria-label')).toBe('Loading more rows');
  });
});
