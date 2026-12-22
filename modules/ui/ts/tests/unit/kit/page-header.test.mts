import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/page-header.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/page-header.tsx';

describe.each(serverKits(solidCases, reactCases))('PageHeader (%s kit)', (_kit, render) => {
  it('shows a named progress bar while it loads, and none when it is still', () => {
    const doc = render('loading');
    expect(one(doc, 'header').getAttribute('aria-busy')).toBe('true');
    expect(one(doc, '[role="progressbar"]').getAttribute('aria-label')).toBe('Reading the users');
    expect(render('still').querySelector('[role="progressbar"], [aria-busy]')).toBeNull();
  });

  it('keeps the adornment out of the heading', () => {
    const doc = render('loading');
    expect([one(doc, 'h1').textContent, one(doc, 'h1 + b').textContent]).toEqual(['Users', 'Beta']);
  });
});
