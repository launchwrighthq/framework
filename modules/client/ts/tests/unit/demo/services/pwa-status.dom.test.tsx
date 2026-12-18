// jsdom: the status area that a demo build draws for the fake installed app host.
import { afterEach, describe, expect, it } from 'vitest';
import { HOST_TOP_VAR } from '../../../../src/demo/services/back-button.mts';
import { drawPwaStatus, PWA_STATUS_HEIGHT, statusColor } from '../../../../src/demo/services/pwa-status.mts';

afterEach(() => {
  document.body.replaceChildren();
  document.head.querySelector('meta[name="theme-color"]')?.remove();
  document.documentElement.style.removeProperty(HOST_TOP_VAR);
});

function themeColor(content: string): void {
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  meta.content = content;
  document.head.append(meta);
}

describe('drawPwaStatus', () => {
  it('draws the clock and the status glyphs first in the body', () => {
    document.body.append(document.createElement('main'));
    const bar = drawPwaStatus(document, 'light');
    expect(document.body.firstElementChild).toBe(bar);
    expect(bar.textContent).toBe('9:41');
    expect(bar.querySelectorAll('svg')).toHaveLength(3);
    expect(document.documentElement.style.getPropertyValue(HOST_TOP_VAR)).toBe(`${PWA_STATUS_HEIGHT}px`);
  });

  it('paints the theme colour of the app with light text on a dark colour', () => {
    themeColor('#000000');
    const bar = drawPwaStatus(document, 'light');
    expect([bar.style.background, bar.style.color]).toEqual(['rgb(0, 0, 0)', 'rgb(255, 255, 255)']);
  });
});

describe('statusColor', () => {
  it('takes the scheme colour when the app names no theme colour', () => {
    expect([statusColor(document, 'light'), statusColor(document, 'dark')]).toEqual(['#ffffff', '#000000']);
  });
});
