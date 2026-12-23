// The server render of the client navigation and media components in both kits.
import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/client-media.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/client-media.tsx';

const texts = (doc: Document, selector: string): string[] => [...doc.querySelectorAll(selector)].map((el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '');

describe.each(serverKits(solidCases, reactCases))('the client navigation (%s kit)', (_kit, render) => {
  it('marks the current item of the bottom navigation and names it with its badge', () => {
    const doc = render('nav');
    const items = [...doc.querySelectorAll('.lw-bottom-nav__item')];
    expect(items.map((el) => [el.tagName, el.getAttribute('aria-current')])).toEqual([
      ['A', 'page'],
      ['A', null],
      ['BUTTON', null],
    ]);
    expect(texts(doc, '.lw-bottom-nav__badge')).toEqual(['99+', '']);
    expect(texts(doc, '.lw-bottom-nav__hint')).toEqual(['120 new messages']);
    expect(one(doc, '.lw-bottom-nav__icon').getAttribute('aria-hidden')).toBe('true');
  });

  it('fixes the bottom navigation and sticks the top bar by default', () => {
    expect(one(render('navFixed'), 'nav').className).toBe('lw-bottom-nav lw-bottom-nav--fixed');
    expect(one(render('bar'), 'header').className).toBe('lw-top-bar lw-top-bar--sticky lw-top-bar--center');
  });

  it('draws only the parts of the top bar that have content', () => {
    const parts = (name: string): string[] => [...render(name).querySelectorAll('header div')].map((el) => el.className);
    expect(parts('bar')).toEqual(['lw-top-bar__row', 'lw-top-bar__title', 'lw-top-bar__end', 'lw-top-bar__below']);
    expect(parts('barEmpty')).toEqual(['lw-top-bar__row', 'lw-top-bar__title']);
  });

  it('gives each page button its place, and hides marks without buttons from a screen reader', () => {
    const doc = render('dots');
    expect([...doc.querySelectorAll('button')].map((el) => [el.getAttribute('aria-label'), el.getAttribute('aria-current')])).toEqual([
      ['1 of 3', null],
      ['2 of 3', 'true'],
      ['3 of 3', null],
    ]);
    expect(one(render('marks'), '.lw-page-indicator').getAttribute('aria-hidden')).toBe('true');
  });

  it('fills the marks before a timed page and holds the fill of a paused timer', () => {
    const doc = render('timed');
    expect(doc.querySelectorAll('.lw-page-indicator__mark--on')).toHaveLength(1);
    expect(one(doc, '.lw-page-indicator__fill').getAttribute('style')?.replace(/\s/g, '')).toMatch(/animation-duration:4000ms;animation-play-state:paused/);
  });

  it('keeps the place of the page buttons of a scroll row on the server', () => {
    const doc = render('row');
    expect([...doc.querySelectorAll('.lw-scroll-row__page')].map((el) => [el.getAttribute('aria-label'), el.hasAttribute('disabled')])).toEqual([
      ['Previous', true],
      ['Next', true],
    ]);
    expect(one(doc, '[role="group"]').getAttribute('aria-label')).toBe('New');
    expect(render('rowBare').querySelector('.lw-scroll-row__head')).toBeNull();
  });

  it('hides the scroll-to-top button until the page scrolls', () => {
    expect(one(render('top'), 'button').hasAttribute('data-shown')).toBe(false);
    const shown = one(render('topShown'), 'button');
    expect([shown.hasAttribute('data-shown'), shown.getAttribute('aria-label')]).toEqual([true, 'Up']);
  });
});

describe.each(serverKits(solidCases, reactCases))('the client media (%s kit)', (_kit, render) => {
  it('draws every slide on the server and lets only the current one take the focus', () => {
    const doc = render('carousel');
    expect([...doc.querySelectorAll('.lw-carousel__slide')].map((el) => [el.textContent?.trim(), el.getAttribute('aria-label'), el.hasAttribute('inert')])).toEqual([
      ['Slide 0', '1 of 3', false],
      ['Slide 1', '2 of 3', true],
      ['Slide 2', '3 of 3', true],
    ]);
    expect(doc.querySelector('.lw-carousel__play')).toBeNull();
  });

  it('gives an autoplay carousel a pause button, and one slide no control', () => {
    expect(one(render('autoplay'), '.lw-carousel__play').getAttribute('aria-label')).toBe('Pause');
    expect(render('single').querySelector('button')).toBeNull();
  });

  it('gives an image its frame ratio, its candidates and lazy loading', () => {
    const doc = render('image');
    expect(one(doc, '.lw-image').getAttribute('style')?.replace(/\s/g, '')).toContain('aspect-ratio:4/3');
    const img = one(doc, 'img');
    expect(['srcset', 'sizes', 'src', 'alt', 'loading'].map((name) => img.getAttribute(name))).toEqual(['/a-400.jpg 400w', '50vw', '/a.jpg', 'A lake', 'lazy']);
  });

  it('puts a blurred copy with no name under the art of a blur fill', () => {
    expect([...render('imageBlur').querySelectorAll('img')].map((el) => [el.className, el.getAttribute('alt')])).toEqual([
      ['lw-image__wash', ''],
      ['lw-image__art', 'A lake'],
    ]);
  });

  it('names the fallback of an image with no source', () => {
    const doc = render('imageNone');
    expect(one(doc, '.lw-image__fallback[role="img"]').getAttribute('aria-label')).toBe('A lake');
    expect(doc.querySelector('img')).toBeNull();
  });

  it('draws the content of the first key', () => {
    const doc = render('swap');
    expect(one(doc, '.lw-content-swap').getAttribute('data-swap')).toBe('idle');
    expect(texts(doc, '.lw-content-swap')).toEqual(['content a']);
  });
});
