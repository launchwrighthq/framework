// The header bar of the fake Telegram host in a demo build: the Mini App runs outside Telegram, so
// the page draws the bar that Telegram shows above a Mini App. It holds the close or back button,
// the app title and the menu dots, in the colours of the Telegram scheme.
import { type DemoTheme, TELEGRAM_THEMES, type TelegramBackButton } from './platform.mts';

/** The attribute of the drawn header bar. */
export const TELEGRAM_BAR_ATTR = 'data-lw-telegram-bar';

/**
 * The CSS variable that holds the height of the host chrome above the app, such as `56px`. An app
 * bar with `position: sticky` sets `top: var(--lw-host-top, 0px)` to stay below it.
 */
export const HOST_TOP_VAR = '--lw-host-top';

/** The height of the Telegram header bar in CSS pixels. */
export const TELEGRAM_BAR_HEIGHT = 56;

/** A back button that the host draws: the button of the `TelegramWebApp` and its header bar. */
export interface DrawnBackButton extends TelegramBackButton {
  bar: HTMLElement;
  button: HTMLButtonElement;
  /** The close button, which shows while the back button hides. */
  close: HTMLButtonElement;
  /** The menu dots on the right. */
  menu: HTMLButtonElement;
}

export interface TelegramBarOptions {
  /** The app title in the bar. Default `Mini App`. */
  title?: string;
}

const SVG = 'http://www.w3.org/2000/svg';

/** The paths of the bar glyphs on a 24 by 24 grid, drawn with a 2 px stroke. */
const GLYPHS = {
  back: 'M19 12H5 M12 19l-7-7 7-7',
  close: 'M18 6 6 18 M6 6l12 12',
} as const;

function glyph(doc: Document, path: string): SVGSVGElement {
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '24');
  svg.setAttribute('height', '24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const p = doc.createElementNS(SVG, 'path');
  p.setAttribute('d', path);
  svg.append(p);
  return svg;
}

/** The menu dots: three filled circles in a column. */
function dots(doc: Document): SVGSVGElement {
  const svg = glyph(doc, '');
  svg.replaceChildren(
    ...[5, 12, 19].map((cy) => {
      const c = doc.createElementNS(SVG, 'circle');
      c.setAttribute('cx', '12');
      c.setAttribute('cy', String(cy));
      c.setAttribute('r', '1.6');
      c.setAttribute('fill', 'currentColor');
      return c;
    }),
  );
  return svg;
}

function barButton(doc: Document, label: string, icon: SVGSVGElement, color: string): HTMLButtonElement {
  const button = doc.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.style.cssText = `display:grid;place-items:center;flex:none;width:40px;height:40px;padding:0;border:0;border-radius:999px;background:none;color:${color};cursor:pointer`;
  button.append(icon);
  return button;
}

function titleBlock(doc: Document, title: string, colors: Readonly<Record<string, string>>): HTMLElement {
  const block = doc.createElement('div');
  block.style.cssText = 'display:grid;flex:1;min-width:0;line-height:1.2';
  const name = doc.createElement('strong');
  name.textContent = title;
  name.style.cssText = 'overflow:hidden;font-size:17px;font-weight:600;white-space:nowrap;text-overflow:ellipsis';
  const kind = doc.createElement('span');
  kind.textContent = 'mini app';
  kind.style.cssText = `font-size:13px;color:${colors.hint_color}`;
  block.append(name, kind);
  return block;
}

/**
 * Draws the header bar of the Telegram host at the start of the body, in the colours of `theme`.
 * Its back button shows while the app holds a host back handler, and its close button otherwise.
 * It sets `HOST_TOP_VAR` on the root element to the bar height.
 */
export function drawTelegramBackButton(doc: Document, theme: DemoTheme, opts: TelegramBarOptions = {}): DrawnBackButton {
  const colors = TELEGRAM_THEMES[theme];
  const bar = doc.createElement('div');
  bar.setAttribute(TELEGRAM_BAR_ATTR, '');
  bar.setAttribute('role', 'banner');
  bar.style.cssText = `position:sticky;top:0;z-index:30;box-sizing:border-box;display:flex;align-items:center;gap:8px;height:${TELEGRAM_BAR_HEIGHT}px;padding:0 6px;background:${colors.bg_color};color:${colors.text_color};border-bottom:1px solid ${colors.secondary_bg_color};font-family:system-ui,-apple-system,Roboto,sans-serif`;
  const button = barButton(doc, 'Back', glyph(doc, GLYPHS.back), colors.text_color ?? 'inherit');
  const close = barButton(doc, 'Close', glyph(doc, GLYPHS.close), colors.text_color ?? 'inherit');
  const menu = barButton(doc, 'More', dots(doc), colors.text_color ?? 'inherit');
  bar.append(button, close, titleBlock(doc, opts.title ?? 'Mini App', colors), menu);
  doc.body.prepend(bar);
  doc.documentElement.style.setProperty(HOST_TOP_VAR, `${TELEGRAM_BAR_HEIGHT}px`);
  const listeners = new Set<() => void>();
  button.addEventListener('click', () => {
    for (const fn of [...listeners]) fn();
  });
  // The inline `display` beats the `hidden` attribute, so both change together.
  const showBack = (back: boolean): void => {
    button.hidden = !back;
    button.style.display = back ? 'grid' : 'none';
    close.hidden = back;
    close.style.display = back ? 'none' : 'grid';
  };
  showBack(false);
  return {
    bar,
    button,
    close,
    menu,
    show: () => showBack(true),
    hide: () => showBack(false),
    onClick: (fn) => void listeners.add(fn),
    offClick: (fn) => void listeners.delete(fn),
  };
}
