import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/phone-frame.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/phone-frame.tsx';

describe.each(serverKits(solidCases, reactCases))('PhoneFrame (%s kit)', (_kit, render) => {
  it('lays its children out at the size of the screen', () => {
    const doc = render('phoneFrame');
    const screen = one(doc, '.lw-phone-frame__screen');
    expect(screen.getAttribute('style')?.replace(/\s/g, '').replace(/;$/, '')).toBe('width:320px;height:568px');
    expect(screen.textContent).toBe('Page');
  });

  it('leaves out the camera pill on request', () => {
    expect(render('phoneFrame').querySelectorAll('.lw-phone-frame__island')).toHaveLength(1);
    expect(render('noIsland').querySelector('.lw-phone-frame__island')).toBeNull();
  });
});
