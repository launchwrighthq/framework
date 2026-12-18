// The status area of the fake PWA host in a demo build: an installed app runs standalone, so the
// phone draws its status bar (clock, signal, battery) above the app in the theme colour of the app.
import { HOST_TOP_VAR } from './back-button.mts';
import type { DemoTheme } from './platform.mts';

/** The attribute of the drawn status area. */
export const PWA_STATUS_ATTR = 'data-lw-pwa-status';

/** The height of the status area in CSS pixels. */
export const PWA_STATUS_HEIGHT = 36;

const SVG = 'http://www.w3.org/2000/svg';

/** The status glyphs on a 24 by 16 grid, filled. */
const ICONS = {
  signal: 'M2 12h3v3H2z M7 9h3v6H7z M12 6h3v9h-3z M17 3h3v12h-3z',
  wifi: 'M12 15l-3-3.2a4.4 4.4 0 0 1 6 0z M5.6 8.4a9.2 9.2 0 0 1 12.8 0l-1.8 1.9a6.6 6.6 0 0 0-9.2 0z M2.2 5a14 14 0 0 1 19.6 0L20 6.9a11.4 11.4 0 0 0-16 0z',
  battery: 'M2 4.5A1.5 1.5 0 0 1 3.5 3h15A1.5 1.5 0 0 1 20 4.5v7a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 2 11.5z M21 6h1.5v4H21z',
} as const;

function icon(doc: Document, path: string): SVGSVGElement {
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 16');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '14');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'currentColor');
  const p = doc.createElementNS(SVG, 'path');
  p.setAttribute('d', path);
  svg.append(p);
  return svg;
}

/** True when the `#rrggbb` colour reads as dark. */
function isDark(hex: string): boolean {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return false;
  const n = Number.parseInt(hex.slice(1), 16);
  return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255 < 0.5;
}

/** The colour of the status area: the `theme-color` meta of the app, else the colour of `theme`. */
export function statusColor(doc: Document, theme: DemoTheme): string {
  const meta = doc.querySelector('meta[name="theme-color"]')?.getAttribute('content')?.trim();
  if (meta !== undefined && /^#[0-9a-f]{6}$/i.test(meta)) return meta;
  return theme === 'dark' ? '#000000' : '#ffffff';
}

/**
 * Draws the status area of an installed app at the start of the body: the clock on the left and
 * the signal, Wi-Fi and battery glyphs on the right. It sets `HOST_TOP_VAR` to its height.
 */
export function drawPwaStatus(doc: Document, theme: DemoTheme): HTMLElement {
  const background = statusColor(doc, theme);
  const bar = doc.createElement('div');
  bar.setAttribute(PWA_STATUS_ATTR, '');
  bar.setAttribute('aria-hidden', 'true');
  bar.style.cssText = `position:sticky;top:0;z-index:30;box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;height:${PWA_STATUS_HEIGHT}px;padding:0 20px 0 28px;background:${background};color:${isDark(background) ? '#ffffff' : '#000000'};font:600 15px/1 system-ui,-apple-system,Roboto,sans-serif`;
  const clock = doc.createElement('span');
  clock.textContent = '9:41';
  const glyphs = doc.createElement('span');
  glyphs.style.cssText = 'display:flex;align-items:center;gap:6px';
  glyphs.append(icon(doc, ICONS.signal), icon(doc, ICONS.wifi), icon(doc, ICONS.battery));
  bar.append(clock, glyphs);
  doc.body.prepend(bar);
  doc.documentElement.style.setProperty(HOST_TOP_VAR, `${PWA_STATUS_HEIGHT}px`);
  return bar;
}
