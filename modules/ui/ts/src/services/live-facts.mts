// The live values of the server facts in the browser, which take over after mount: the browser
// time zone and the viewport class of the window width. Both kits read them. No UI library here.
import { factCookie, type Viewport } from './facts.mts';

// The root package also runs in Node, with no DOM types: these name the parts of the window read.
interface ViewportQuery {
  readonly matches: boolean;
  addEventListener(type: 'change', listener: () => void): void;
  removeEventListener(type: 'change', listener: () => void): void;
}
export interface ViewportWindow {
  readonly innerWidth: number;
  readonly matchMedia?: (query: string) => ViewportQuery;
}

/** The width in CSS pixels where the tablet and the desktop viewport start. */
export const VIEWPORT_FROM = { tablet: 600, desktop: 1024 } as const;

/** The IANA time zone of the browser. */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The viewport class of a width: phone below 600 px, tablet below 1024 px, else desktop. */
export function viewportOfWidth(width: number): Viewport {
  if (width < VIEWPORT_FROM.tablet) return 'phone';
  return width < VIEWPORT_FROM.desktop ? 'tablet' : 'desktop';
}

/**
 * Calls `onChange` with the viewport class of the window now and on each change of the media
 * queries. A window without `matchMedia` gives the class of its inner width once.
 */
export function watchViewport(win: ViewportWindow, onChange: (viewport: Viewport) => void): () => void {
  const matchMedia = win.matchMedia?.bind(win);
  if (typeof matchMedia !== 'function') {
    onChange(viewportOfWidth(win.innerWidth));
    return () => undefined;
  }
  // 0.02 px below the bound: a fractional width at the bound still counts as the larger class.
  const phone = matchMedia(`(max-width: ${VIEWPORT_FROM.tablet - 0.02}px)`);
  const tablet = matchMedia(`(max-width: ${VIEWPORT_FROM.desktop - 0.02}px)`);
  const read = (): void => onChange(phone.matches ? 'phone' : tablet.matches ? 'tablet' : 'desktop');
  phone.addEventListener('change', read);
  tablet.addEventListener('change', read);
  read();
  return () => {
    phone.removeEventListener('change', read);
    tablet.removeEventListener('change', read);
  };
}

/** Writes one fact cookie, so the next server render reads the live value. */
export function writeFact(doc: { cookie: string }, name: string, value: string): void {
  doc.cookie = factCookie(name, value);
}
