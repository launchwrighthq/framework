// jsdom: the back button that a demo build draws for the fake Telegram host.
import { afterEach, describe, expect, it } from 'vitest';
import { drawTelegramBackButton } from '../../../../src/demo/services/back-button.mts';
import { fakeTelegramWebApp, TELEGRAM_THEMES } from '../../../../src/demo/services/platform.mts';
import { createTelegramPlatform } from '../../../../src/index.mts';

afterEach(() => {
  document.body.replaceChildren();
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
});

/** jsdom gives an inline colour back as `rgb(r, g, b)`. */
function hexToRgb(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}
