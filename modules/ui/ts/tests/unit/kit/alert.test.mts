import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/alert.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/alert.tsx';

describe.each(serverKits(solidCases, reactCases))('Alert (%s kit)', (_kit, render) => {
  it('puts the title and the body of a critical banner in one text block, and announces it', () => {
    const doc = render('critical');
    const alert = one(doc, '.lw-alert--critical');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(one(doc, '.lw-alert__text').textContent).toBe('Payments are off.No order can close.');
    expect(one(doc, '.lw-alert__action > button').textContent).toBe('Open');
  });

  it('draws a given icon in place of the icon of the tone, and none for null', () => {
    const own = render('icon');
    expect(one(own, '.lw-alert__icon[aria-hidden="true"] > svg').id).toBe('own');
    expect(own.querySelectorAll('svg')).toHaveLength(1);
    expect(render('noIcon').querySelectorAll('.lw-alert__icon')).toHaveLength(0);
  });
});
