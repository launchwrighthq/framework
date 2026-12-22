import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/field.tsx';
import { byId, one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/field.tsx';

describe.each(serverKits(solidCases, reactCases))('Field (%s kit)', (_kit, render) => {
  it('shows the tip, the aside and the counter around the control', () => {
    const doc = render('full');
    expect(one(doc, '.lw-field__head > label').getAttribute('for')).toBe('subject');
    expect(one(doc, '.lw-field__head button').getAttribute('aria-label')).toBe('About Subject');
    expect(one(doc, '.lw-field__aside').textContent).toBe('Why?');
    const count = one(doc, '.lw-field__foot > .lw-field__count');
    expect([count.textContent, count.getAttribute('data-over')]).toEqual(['41/40', 'true']);
    expect(one(doc, '.lw-field').getAttribute('data-wide')).toBe('true');
  });

  it('puts the error in the place of the hint and describes the control with it', () => {
    const doc = render('full');
    const input = one(doc, 'input');
    expect(byId(doc, input.getAttribute('aria-describedby')).textContent).toBe('Use 40 characters at most.');
    expect([input.getAttribute('aria-invalid'), one(doc, '.lw-field__error').getAttribute('role'), doc.querySelector('.lw-field__hint')]).toEqual(['true', 'alert', null]);
  });

  it('writes the counter text of the parent', () => {
    const count = one(render('countText'), '.lw-field__count');
    expect([count.textContent, count.getAttribute('data-over')]).toEqual(['12 of 40', null]);
  });

  it('keeps a hidden label for assistive technology', () => {
    const label = one(render('labelHidden'), 'label');
    expect([label.className, label.textContent, label.getAttribute('for')]).toEqual(['lw-field__label lw-field__label--hidden', 'Search', 'search']);
  });

  it('keeps an empty live line with reserveLine', () => {
    const line = one(render('reserved'), '.lw-field__foot > .lw-field__message');
    expect([line.getAttribute('aria-live'), line.textContent]).toEqual(['polite', '']);
  });
});
