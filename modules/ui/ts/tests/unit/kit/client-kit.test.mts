// The markup of the skins, the shapes, the badge dot, the full screen layer and the back button, in the server render of both kits.
import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/client-kit.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/client-kit.tsx';

const names = (el: Element): string[] => el.className.trim().split(/\s+/);

describe.each(serverKits(solidCases, reactCases))('Client kit (%s kit)', (_kit, render) => {
  it('adds the class of a skin to a button and a badge', () => {
    const doc = render('skins');
    expect(names(one(doc, 'button'))).toEqual(['lw-button', 'lw-button--primary', 'lw-button--md', 'lw-button--glow']);
    expect(names(one(doc, 'span.lw-badge'))).toEqual(['lw-badge', 'lw-badge--neutral', 'lw-badge--glow']);
  });

  it('gives a button the class of its shape and of the full width', () => {
    const [square, circle, full] = [...render('shapes').querySelectorAll('button')].map(names);
    expect(square).toEqual(['lw-button', 'lw-button--primary', 'lw-button--lg', 'lw-button--square']);
    expect(circle).toContain('lw-button--circle');
    expect(full).toContain('lw-button--full');
  });

  it('draws a dot in the primary tone by default and keeps its text for assistive technology', () => {
    const dot = one(render('dot'), '.lw-badge');
    expect(names(dot)).toEqual(expect.arrayContaining(['lw-badge--error', 'lw-badge--dot']));
    expect(one(render('dot'), '.lw-badge__text').textContent?.trim()).toBe('3 new');
    expect(names(one(render('plainDot'), '.lw-badge'))).toContain('lw-badge--primary');
  });

  it('names the full screen layer by a hidden title, with its ground out of the accessibility tree', () => {
    const doc = render('fullScreen');
    const layer = one(doc, '[role="dialog"]');
    expect(names(layer)).toEqual(['lw-full-screen', 'lw-full-screen--bare', 'lw-full-screen--drag']);
    expect(doc.getElementById(layer.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Welcome');
    expect(one(doc, '#art').parentElement?.getAttribute('aria-hidden')).toBe('true');
    expect(one(doc, '.lw-full-screen__back').getAttribute('aria-label')).toBe('Back');
    expect([...one(doc, '.lw-full-screen__body').children].map((el) => el.className)).toEqual(['lw-full-screen__content', 'lw-full-screen__footer']);
  });

  it('puts a centred sheet at the bottom on a small screen, with its size', () => {
    const sheet = one(render('centred'), '[role="dialog"]');
    expect(names(sheet)).toEqual(['lw-sheet', 'lw-sheet--bottom', 'lw-sheet--lg', 'lw-sheet--centred', 'lw-sheet--drag']);
    expect(sheet.getAttribute('data-side')).toBe('bottom');
  });

  it('names the back button with the kit text', () => {
    expect(one(render('backButton'), 'button').getAttribute('aria-label')).toBe('Back');
    const disc = one(render('innerProvider'), 'button');
    expect([disc.getAttribute('aria-label'), names(disc)]).toEqual(['Zurueck', ['lw-back-button', 'lw-back-button--disc']]);
  });

  it('draws no back button and no ground in a plain dialog', () => {
    expect(render('dialog').querySelector('[class*="__back"]:not([class*="backdrop"]), [class*="__ground"]')).toBeNull();
  });
});
