import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/button.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/button.tsx';

describe.each(serverKits(solidCases, reactCases))('Button (%s kit)', (_kit, render) => {
  it('takes the class of its variant and its size', () => {
    const looks = [...render('variants').querySelectorAll('button')].map((el) => el.className.trim());
    expect(looks).toEqual(['lw-button lw-button--outline lw-button--xs', 'lw-button lw-button--link lw-button--icon-sm']);
  });

  it('renders a link for an href', () => {
    const link = one(render('link'), 'a');
    expect(['href', 'target', 'rel', 'type', 'role', 'aria-disabled'].map((name) => link.getAttribute(name))).toEqual(['/docs', '_blank', 'noopener', null, null, null]);
    expect(link.className.trim()).toBe('lw-button lw-button--outline lw-button--md');
  });

  it('takes the address away from a link that is off', () => {
    const link = one(render('linkOff'), 'a');
    expect(['href', 'role', 'aria-disabled'].map((name) => link.getAttribute(name))).toEqual([null, 'link', 'true']);
  });
});
