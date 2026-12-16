// The header bar of the fake Telegram host in a demo build: the Mini App runs outside Telegram, so
// the page draws the back button that Telegram shows above a Mini App.
import { type DemoTheme, TELEGRAM_THEMES, type TelegramBackButton } from './platform.mts';

/** The attribute of the drawn header bar. */
export const TELEGRAM_BAR_ATTR = 'data-lw-telegram-bar';

/** A back button that the host draws: the button of the `TelegramWebApp` and its header bar. */
export interface DrawnBackButton extends TelegramBackButton {
  bar: HTMLElement;
  button: HTMLButtonElement;
}

/**
 * Draws the header bar of the Telegram host at the start of the body, in the colours of `theme`.
 * Its back button shows while the app shows the host back button.
 */
export function drawTelegramBackButton(doc: Document, theme: DemoTheme): DrawnBackButton {
  const colors = TELEGRAM_THEMES[theme];
  const bar = doc.createElement('div');
  bar.setAttribute(TELEGRAM_BAR_ATTR, '');
  bar.style.cssText = `position:sticky;top:0;z-index:20;display:flex;align-items:center;min-height:44px;padding:0 8px;background:${colors.bg_color};color:${colors.text_color};border-bottom:1px solid ${colors.secondary_bg_color}`;
  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = '‹ Back';
  button.setAttribute('aria-label', 'Back');
  button.hidden = true;
  button.style.cssText = `border:0;background:none;font:inherit;font-size:16px;color:${colors.link_color};cursor:pointer;padding:8px`;
  bar.append(button);
  doc.body.prepend(bar);
  const listeners = new Set<() => void>();
  button.addEventListener('click', () => {
    for (const fn of [...listeners]) fn();
  });
  return {
    bar,
    button,
    show: () => void (button.hidden = false),
    hide: () => void (button.hidden = true),
    onClick: (fn) => void listeners.add(fn),
    offClick: (fn) => void listeners.delete(fn),
  };
}
