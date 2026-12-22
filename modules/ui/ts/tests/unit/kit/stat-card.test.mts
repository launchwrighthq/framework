import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/stat-card.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/stat-card.tsx';

describe.each(serverKits(solidCases, reactCases))('StatCard (%s kit)', (_kit, render) => {
  it('puts the live dot, the label and the tip in its head', () => {
    const doc = render('full');
    const head = one(doc, '.lw-stat-card__head');
    expect(head.firstElementChild?.className).toBe('lw-live-dot lw-live-dot--on');
    expect(one(doc, '.lw-stat-card__label').textContent).toBe('Online');
    expect(head.querySelector('[role="tooltip"]')?.textContent).toBe('People with an open page.');
  });

  it('shows the hint, each secondary line, the action and the chart', () => {
    const doc = render('full');
    expect(one(doc, '.lw-stat-card__hint').textContent).toBe('Now');
    expect(Array.from(doc.querySelectorAll('.lw-stat-card__secondary')).map((el) => el.textContent)).toEqual(['Web 90', 'App 38']);
    expect(one(doc, '.lw-stat-card__corner > a').textContent).toBe('Open');
    expect(one(doc, 'section > :last-child').className).toBe('lw-stat-card__chart');
    expect(one(doc, 'section').className).toBe('lw-stat-card lw-stat-card--live lw-stat-card--chart');
    expect(one(doc, '.lw-stat-card__icon').className).toContain('lw-stat-card__icon--ring');
  });

  it('is a label and a value without the other props', () => {
    expect(Array.from(one(render('plain'), 'section').children).map((el) => el.className)).toEqual(['lw-stat-card__head', 'lw-stat-card__value']);
  });
});
