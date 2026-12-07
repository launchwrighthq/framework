// The GA4 client id of the visitor, once the tag has written the `_ga` cookie. An app passes it to
// a server call, so the server event joins the browser session.
import { state } from './state.mts';

/** The longest wait for the `_ga` cookie, in milliseconds. */
export const READY_TIMEOUT_MS = 20_000;
const READY_POLL_MS = 250;

/** The client id of a `_ga` cookie: `GA1.1.<a>.<b>` gives `<a>.<b>`. Undefined without one. */
function clientIdOf(cookie: string): string | undefined {
  for (const part of cookie.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name !== '_ga') continue;
    const fields = rest.join('=').split('.');
    if (fields.length >= 4) return fields.slice(-2).join('.');
  }
  return undefined;
}

/**
 * Resolves with the GA4 client id when the tag has written the `_ga` cookie, or with `''` after
 * 20000 ms. It resolves with `''` at once without a gtag tracker: the `server` transport keeps
 * its client id in an HttpOnly cookie that the page cannot read.
 */
export function whenAnalyticsReady(): Promise<string> {
  const s = state();
  if (s === undefined || s.transport !== 'gtag' || s.loader === 'off' || typeof document === 'undefined') return Promise.resolve('');
  return new Promise((resolve) => {
    let waited = 0;
    const look = (): void => {
      const id = clientIdOf(document.cookie);
      if (id !== undefined) resolve(id);
      else if (waited >= READY_TIMEOUT_MS || state() !== s) resolve('');
      else {
        waited += READY_POLL_MS;
        s.timers.set(look, READY_POLL_MS);
      }
    };
    look();
  });
}
