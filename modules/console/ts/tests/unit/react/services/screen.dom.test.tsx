// The console loading screen: the centred column, the ring in the primary colour, the grace of
// 200 ms, and the static form that React takes over.
import { fakeTimers } from '@launchwrighthq/testing';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOADER_CSS } from '../../../../src/react/services/loader-css.mts';
import { graceLeft, LOADER_GRACE_MS } from '../../../../src/react/services/loader-grace.mts';
import { consoleLoaderHtml } from '../../../../src/react/services/loader-static.mts';
import { LoadingScreen } from '../../../../src/react/services/screen.tsx';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const LOGO = { name: 'Podcasts', logo: '/logo.svg' };

/** The tag and the class of each element, in document order. */
function shape(root: Element): string[] {
  return [root, ...root.querySelectorAll('*')].map((el) => `${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''}`);
}

/** The declarations of the first rule whose selector is `selector`. */
function rule(selector: string): string {
  const start = LOADER_CSS.indexOf(`\n${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  return LOADER_CSS.slice(start, LOADER_CSS.indexOf('}', start));
}

describe('LoadingScreen', () => {
  it('draws the mark, the name, the ring and the status line in one column', () => {
    render(<LoadingScreen brand="Podcasts" label="Loading the console" />);
    const main = screen.getByTestId('console-loading');
    expect(main.className).toBe('lw-console-loader');
    expect(shape(main)).toEqual([
      'main.lw-console-loader',
      'div.lw-console-loader-column',
      'div.lw-console-loader-brand',
      'span.lw-console-loader-mark',
      'span.lw-console-loader-name',
      'span.lw-console-loader-ring',
      'p.lw-console-loader-text',
    ]);
    expect(main.querySelector('.lw-console-loader-mark')?.textContent).toBe('P');
    expect(screen.getByRole('status').textContent).toBe('PPodcastsLoading the console');
  });

  it('shows the logo image of a logo brand as the mark', () => {
    render(<LoadingScreen brand={LOGO} label="Loading the console" />);
    const mark = screen.getByTestId('console-loading').querySelector('img.lw-console-loader-mark');
    expect(mark?.getAttribute('src')).toBe(LOGO.logo);
    expect(mark?.getAttribute('alt')).toBe('');
  });

  it('keeps the ring and the line hidden for the grace of 200 ms', () => {
    fakeTimers();
    render(<LoadingScreen brand="Podcasts" label="Loading the console" />);
    const column = screen.getByRole('status');
    expect(column.getAttribute('data-wait')).toBe('true');
    act(() => vi.advanceTimersByTime(LOADER_GRACE_MS - 1));
    expect(column.getAttribute('data-wait')).toBe('true');
    act(() => vi.advanceTimersByTime(1));
    expect(column.hasAttribute('data-wait')).toBe(false);
  });

  it('renders the class tree of the static screen for the same brand', () => {
    render(<LoadingScreen brand={LOGO} label="Loading the console" />);
    const page = document.createElement('div');
    page.innerHTML = consoleLoaderHtml({ brand: LOGO }).markup;
    expect(shape(screen.getByTestId('console-loading'))).toEqual(shape(page.firstElementChild as Element));
  });
});

describe('graceLeft', () => {
  it('continues the grace of a static screen from the page open', () => {
    const doc = document.implementation.createHTMLDocument('console');
    doc.body.innerHTML = `<div id="root">${consoleLoaderHtml({ brand: 'Podcasts' }).markup}</div>`;
    expect(graceLeft(doc, 150)).toBe(50);
    expect(graceLeft(doc, 450)).toBe(0);
  });

  it('gives the whole grace when no static screen is on the page', () => {
    expect(graceLeft(document.implementation.createHTMLDocument('console'), 450)).toBe(LOADER_GRACE_MS);
  });
});

describe('LOADER_CSS', () => {
  it('centres the loader on both axes of the viewport', () => {
    const box = rule('.lw-console-loader');
    expect(box).toContain('position: fixed; inset: 0;');
    expect(box).toContain('display: grid; place-items: center;');
  });

  it('draws a 40 px ring in the primary colour on a tinted track', () => {
    expect(LOADER_CSS).toContain('--lw-console-loader-accent: var(--lw-color-primary, var(--lw-brand-splash-accent,');
    const ring = rule('.lw-console-loader-ring');
    expect(ring).toContain('width: 40px; height: 40px;');
    expect(ring).toContain('border-top-color: var(--lw-console-loader-accent);');
    expect(ring).toContain('color-mix(in srgb, var(--lw-console-loader-accent) 20%, transparent)');
  });

  it('stops the spin under reduced motion', () => {
    const reduced = LOADER_CSS.slice(LOADER_CSS.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain('.lw-console-loader-ring { animation: none;');
    expect(reduced).not.toContain('lw-console-loader-spin');
  });
});
