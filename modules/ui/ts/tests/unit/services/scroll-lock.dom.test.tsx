import { afterEach, describe, expect, it } from 'vitest';
import { isScrollLocked, lockScroll, SCROLL_ROOT_ATTRIBUTE } from '../../../src/react/index.mts';

const releases: Array<() => void> = [];
const added: HTMLElement[] = [];
afterEach(() => {
  for (const release of releases.splice(0)) release();
  for (const el of added.splice(0)) el.remove();
  document.documentElement.removeAttribute('style');
});

function hold(): () => void {
  const release = lockScroll();
  releases.push(release);
  return release;
}

describe('lockScroll', () => {
  it('stops the root element on the y axis and leaves the x axis', () => {
    document.documentElement.style.overflowX = 'clip';
    const release = hold();
    expect(document.documentElement.style.overflowY).toBe('hidden');
    expect(document.documentElement.style.overflowX).toBe('clip');
    release();
    expect(document.documentElement.style.overflowY).toBe('');
  });

  it('locks the marked scroll root instead of the root element', () => {
    const scroller = document.createElement('div');
    scroller.setAttribute(SCROLL_ROOT_ATTRIBUTE, '');
    document.body.append(scroller);
    added.push(scroller);
    hold();
    expect(scroller.style.overflowY).toBe('hidden');
    expect(document.documentElement.style.overflowY).toBe('');
  });

  it('stays locked until the last of two holders releases', () => {
    const first = hold();
    const second = hold();
    first();
    first();
    expect(isScrollLocked()).toBe(true);
    expect(document.documentElement.style.overflowY).toBe('hidden');
    second();
    expect(isScrollLocked()).toBe(false);
    expect(document.documentElement.style.overflowY).toBe('');
  });

  it('puts back the inline value that it found', () => {
    document.documentElement.style.overflowY = 'scroll';
    const release = hold();
    release();
    expect(document.documentElement.style.overflowY).toBe('scroll');
  });
});
