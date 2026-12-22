import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/form-section.tsx';
import { byId, one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/form-section.tsx';

describe.each(serverKits(solidCases, reactCases))('FormSection (%s kit)', (_kit, render) => {
  it('is a region that its title labels', () => {
    const doc = render('formSection');
    const section = one(doc, 'section');
    const title = byId(doc, section.getAttribute('aria-labelledby'));
    expect([title.tagName, title.textContent, section.className]).toEqual(['H3', 'Reminders', 'lw-form-section']);
    expect(one(doc, '.lw-form-section__body').getAttribute('data-columns')).toBe('1');
  });

  it('draws a card with two columns, a tip and an action', () => {
    const doc = render('card');
    expect(one(doc, 'section').className).toBe('lw-form-section lw-form-section--card');
    expect([one(doc, 'h2').textContent, one(doc, '.lw-form-section__head > .lw-tooltip button').getAttribute('aria-label'), one(doc, '.lw-form-section__action').textContent]).toEqual(['Reminders', 'More information', 'Reset']);
    expect(one(doc, '.lw-form-section__body').getAttribute('data-columns')).toBe('2');
  });

  it('shows an info node as it is', () => {
    const doc = render('infoNode');
    expect([one(doc, '.lw-form-section__head > em').textContent, doc.querySelector('.lw-tooltip')]).toEqual(['Paused', null]);
  });
});
