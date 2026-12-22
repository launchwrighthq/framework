// The behavior of the client navigation and media components in both kits. The scroll, the drag and
// the snap need a layout, so playground/tests/e2e/kit-client-media.e2e.mts covers them.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { log } from '../../support/cases.mts';
import { kitsOf, press } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/client-media.tsx';
import { cases as solidCases } from '../../support/solid/client-media.tsx';

let container: HTMLElement;
let unmount: (() => void) | undefined;
let hidden = false;

function setMotion(reduce: boolean): void {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: reduce }) });
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  log.length = 0;
  hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  setMotion(false);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  container.remove();
  vi.useRealTimers();
  Reflect.deleteProperty(window, 'matchMedia');
  Reflect.deleteProperty(document, 'hidden');
});

const find = <E extends HTMLElement>(selector: string): E => {
  const el = container.querySelector<E>(selector);
  if (el === null) throw new Error(`no element ${selector} in ${container.innerHTML}`);
  return el;
};
const fire = (el: EventTarget, event: Event): Promise<void> => act(async () => void el.dispatchEvent(event));
const click = (el: HTMLElement, init: MouseEventInit = {}): Promise<void> => fire(el, new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
const pass = (ms: number): Promise<void> => act(async () => void vi.advanceTimersByTime(ms));
const button = (name: string): HTMLButtonElement => {
  const el = [...container.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name);
  if (el === undefined) throw new Error(`no button ${name}`);
  return el;
};
// React writes the attribute, Solid the property, and jsdom does not tie the two.
const slide = (): number => [...container.querySelectorAll<HTMLElement>('.lw-carousel__slide')].findIndex((el) => !el.hasAttribute('inert') && el.inert !== true);

describe.each(kitsOf(solidCases, reactCases))('BottomNav and PageIndicator (%s kit)', (_kit, mount) => {
  it('calls onSelect in place of the link, and leaves a click with a modifier key to the browser', async () => {
    unmount = await mount('nav', container);
    const plain = new MouseEvent('click', { bubbles: true, cancelable: true });
    await fire(find('a[href="/files"]'), plain);
    expect([log.splice(0), plain.defaultPrevented]).toEqual([['none'], true]);
    const modified = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
    // The test document must not open the link that the component leaves alone.
    container.addEventListener('click', (event) => event.preventDefault(), { once: true });
    await fire(find('a[href="/files"]'), modified);
    expect(log).toEqual([]);
  });

  it('gives the chosen page', async () => {
    unmount = await mount('dots', container);
    await click(button('3 of 3'));
    expect(log).toEqual(['page 2']);
  });
});

describe.each(kitsOf(solidCases, reactCases))('Carousel (%s kit)', (_kit, mount) => {
  it('wraps at both ends with the buttons and the arrow keys', async () => {
    unmount = await mount('carousel', container);
    await click(button('Previous'));
    expect(slide()).toBe(2);
    find('.lw-carousel__track').focus();
    await press('ArrowRight');
    await press('ArrowRight');
    expect([slide(), log]).toEqual([1, ['slide 2', 'slide 0', 'slide 1']]);
  });

  it('turns by time and wraps', async () => {
    unmount = await mount('autoplay', container);
    await pass(4000);
    expect(slide()).toBe(1);
    await pass(8000);
    expect(slide()).toBe(0);
  });

  it('keeps the time that is left while the pointer is on it', async () => {
    unmount = await mount('autoplay', container);
    await pass(3000);
    await fire(find('.lw-carousel'), new Event('pointerenter'));
    await pass(20_000);
    expect(slide()).toBe(0);
    expect(find('.lw-page-indicator__fill').style.animationPlayState).toBe('paused');
    await fire(find('.lw-carousel'), new Event('pointerleave'));
    await pass(999);
    expect(slide()).toBe(0);
    await pass(1);
    expect(slide()).toBe(1);
  });

  it('stands still on a hidden page', async () => {
    unmount = await mount('autoplay', container);
    hidden = true;
    await fire(document, new Event('visibilitychange'));
    await pass(20_000);
    expect(slide()).toBe(0);
    hidden = false;
    await fire(document, new Event('visibilitychange'));
    await pass(4000);
    expect(slide()).toBe(1);
  });

  it('stops with the pause button', async () => {
    unmount = await mount('autoplay', container);
    await click(button('Pause'));
    await pass(20_000);
    expect(slide()).toBe(0);
    await click(button('Play'));
    await pass(4000);
    expect(slide()).toBe(1);
  });

  it('starts paused under reduced motion', async () => {
    setMotion(true);
    unmount = await mount('autoplay', container);
    await pass(20_000);
    expect([slide(), button('Play').className]).toEqual([0, 'lw-carousel__play']);
  });
});

describe.each(kitsOf(solidCases, reactCases))('Image (%s kit)', (_kit, mount) => {
  it('drops the candidates first and then shows the fallback', async () => {
    unmount = await mount('image', container);
    await fire(find('img'), new Event('error'));
    expect([find('img').hasAttribute('srcset'), find('img').getAttribute('src')]).toEqual([false, '/a.jpg']);
    await fire(find('img'), new Event('error'));
    expect(find('[role="img"]').getAttribute('aria-label')).toBe('A lake');
  });

  it('shows art of another shape whole over a blurred copy', async () => {
    unmount = await mount('imageAuto', container);
    const img = find<HTMLImageElement>('img');
    for (const [name, value] of Object.entries({ naturalWidth: 600, naturalHeight: 900, clientWidth: 320, clientHeight: 180 })) Object.defineProperty(img, name, { configurable: true, value });
    await fire(img, new Event('load'));
    expect(find('.lw-image').className).toBe('lw-image lw-image--blur');
    expect(container.querySelectorAll('img')).toHaveLength(2);
  });
});

describe.each(kitsOf(solidCases, reactCases))('ContentSwap (%s kit)', (_kit, mount) => {
  const swap = (): Array<string | null> => {
    const box = find('.lw-content-swap');
    return [box.getAttribute('data-swap'), box.textContent, box.style.minHeight];
  };

  it('fades the old content out, holds its height for the placeholder and shows the new content', async () => {
    unmount = await mount('swap', container);
    find('.lw-content-swap').getBoundingClientRect = () => new DOMRect(0, 0, 100, 240);
    await click(button('change'));
    expect(swap()).toEqual(['out', 'content a', '240px']);
    await pass(120);
    expect(swap()).toEqual(['hold', 'wait 240', '240px']);
    await click(button('ready'));
    expect(swap()).toEqual(['in', 'content b', '']);
    await pass(200);
    expect(swap()).toEqual(['idle', 'content b', '']);
  });

  it('cuts to the new content under reduced motion', async () => {
    setMotion(true);
    unmount = await mount('swap', container);
    await click(button('ready'));
    expect(swap()).toEqual(['idle', 'content b', '']);
  });
});

describe.each(kitsOf(solidCases, reactCases))('ScrollToTop and TopBar (%s kit)', (_kit, mount) => {
  const scrollTo = async (px: number): Promise<void> => {
    Object.defineProperty(window, 'scrollY', { configurable: true, value: px });
    await fire(window, new Event('scroll'));
  };
  afterEach(() => Reflect.deleteProperty(window, 'scrollY'));

  it('shows the button after its scroll and hides it again', async () => {
    unmount = await mount('top', container);
    await scrollTo(100);
    expect(find('button').hasAttribute('data-shown')).toBe(false);
    await scrollTo(101);
    expect(find('button').hasAttribute('data-shown')).toBe(true);
    await scrollTo(0);
    expect(find('button').hasAttribute('data-shown')).toBe(false);
  });

  it('marks the bar when the page moves under it', async () => {
    unmount = await mount('bar', container);
    expect(find('header').hasAttribute('data-scrolled')).toBe(false);
    await scrollTo(8);
    expect(find('header').hasAttribute('data-scrolled')).toBe(true);
  });
});
