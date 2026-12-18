// jsdom: the back button that a demo build draws for the fake Telegram host.
import { afterEach, describe, expect, it } from 'vitest';
import { drawTelegramBackButton, HOST_TOP_VAR, TELEGRAM_BAR_HEIGHT } from '../../../../src/demo/services/back-button.mts';
import { fakeTelegramWebApp, TELEGRAM_THEMES } from '../../../../src/demo/services/platform.mts';
import { createTelegramPlatform } from '../../../../src/index.mts';

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.style.removeProperty(HOST_TOP_VAR);
});

describe('drawTelegramBackButton', () => {
  it('shows the button while the app holds a back handler', () => {
    const drawn = drawTelegramBackButton(document, 'light');
    const platform = createTelegramPlatform(fakeTelegramWebApp('light', { backButton: drawn }));
    expect(drawn.button.hidden).toBe(true);
    let backs = 0;
    const off = platform.onBack(() => void (backs += 1));
    expect(drawn.button.hidden).toBe(false);
    drawn.button.click();
    expect(backs).toBe(1);
    off();
    expect(drawn.button.hidden).toBe(true);
    drawn.button.click();
    expect(backs).toBe(1);
  });

  it('draws the bar first in the body in the theme colours', () => {
    document.body.append(document.createElement('main'));
    const drawn = drawTelegramBackButton(document, 'dark');
    expect(document.body.firstElementChild).toBe(drawn.bar);
    expect(drawn.bar.style.background).toBe(hexToRgb(TELEGRAM_THEMES.dark.bg_color ?? ''));
  });

  it('shows the close button in place of the back button on the first screen', () => {
    const drawn = drawTelegramBackButton(document, 'light');
    expect([drawn.close.style.display, drawn.button.style.display]).toEqual(['grid', 'none']);
    drawn.show();
    expect([drawn.close.style.display, drawn.button.style.display]).toEqual(['none', 'grid']);
    expect([drawn.close.hidden, drawn.button.hidden]).toEqual([true, false]);
  });

  it('shows the app title and the menu dots in the text colour of the scheme', () => {
    const drawn = drawTelegramBackButton(document, 'dark', { title: 'Stories' });
    expect(drawn.bar.querySelector('strong')?.textContent).toBe('Stories');
    expect(drawn.menu.getAttribute('aria-label')).toBe('More');
    expect(drawn.menu.querySelectorAll('circle')).toHaveLength(3);
    expect(drawn.menu.style.color).toBe(hexToRgb(TELEGRAM_THEMES.dark.text_color ?? ''));
  });

  it('sets the host top offset to the bar height', () => {
    drawTelegramBackButton(document, 'light');
    expect(document.documentElement.style.getPropertyValue(HOST_TOP_VAR)).toBe(`${TELEGRAM_BAR_HEIGHT}px`);
  });
});

/** jsdom gives an inline colour back as `rgb(r, g, b)`. */
function hexToRgb(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}
