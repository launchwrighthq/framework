// SectionHead of the React kit and its Solid twin, mounted in jsdom.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kits } from '../../../support/kits.mts';

let container: HTMLElement;
let unmount: (() => void) | undefined;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  container.remove();
});

function $(selector: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(selector);
  if (el === null) throw new Error(`no element ${selector} in ${container.innerHTML}`);
  return el;
}

function classes(el: Element): string[] {
  return (el.getAttribute('class') ?? '').split(' ').filter(Boolean);
}

describe.each(kits)('SectionHead (%s kit)', (_kit, mount) => {
  it('draws an h1 for level 1 with the title size modifier', async () => {
    unmount = await mount('sectionHeadPage', container);
    const title = $('.lw-section-head__title');
    expect(title.tagName).toBe('H1');
    expect(title.textContent).toBe('Account overview');
    expect(classes(title)).toEqual(['lw-section-head__title', 'lw-section-head__title--h1']);
  });

  it('accepts the tag name as a level and defaults to h2', async () => {
    unmount = await mount('sectionHeadWidget', container);
    expect($('.lw-section-head__title').tagName).toBe('H3');
    unmount();
    unmount = await mount('sectionHeadDefault', container);
    expect($('.lw-section-head__title').tagName).toBe('H2');
  });

  it('puts the hint and the status on the title line and the actions beside it', async () => {
    unmount = await mount('sectionHeadPage', container);
    const line = $('.lw-section-head__line');
    expect(line.querySelector('.lw-info-tooltip')?.getAttribute('aria-label')).toBe('More information');
    expect(line.querySelector('.lw-section-head__status .lw-badge')?.textContent).toBe('live');
    const layout = $('.lw-section-head__layout');
    const parts = Array.from(layout.children).map((el) => classes(el)[0]);
    expect(parts).toEqual(['lw-section-head__line', 'lw-section-head__description', 'lw-section-head__actions']);
    expect($('.lw-section-head__actions button').textContent).toBe('Manage accounts');
    expect($('.lw-section-head__description').textContent).toBe('Your accounts in one place');
  });

  it('draws no description, hint, status or actions slot when the props are empty', async () => {
    unmount = await mount('sectionHeadWidget', container);
    const layout = $('.lw-section-head__layout');
    expect(Array.from(layout.children).map((el) => classes(el)[0])).toEqual(['lw-section-head__line']);
    expect($('.lw-section-head__line').children).toHaveLength(1);
  });
});
