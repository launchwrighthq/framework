// The web sign-in of a parity run: `POST /__qa/session` signs the QA persona in, and each browser
// context of the run starts with its session cookie. A page behind sign-in then renders for the
// persona, as it does for a reader.
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The path of the QA persona sign-in of the `qa` module. */
export const QA_SESSION_PATH = '/__qa/session';

/** One cookie of a browser context, in the shape of Playwright `storageState`. */
export interface SessionCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  /** The `Secure` attribute. Chromium refuses a `__Host-` cookie without it, and sends it to a loopback origin. */
  secure: boolean;
  httpOnly: boolean;
}

/** True when the attributes of a `Set-Cookie` line hold `name`, in any case. */
function hasAttribute(attributes: readonly string[], name: string): boolean {
  return attributes.some((a) => a.trim().toLowerCase() === name);
}

/** The cookies of the `Set-Cookie` headers of `res`, for the host of `origin`. */
export function sessionCookies(res: Response, origin: string): SessionCookie[] {
  const domain = new URL(origin).hostname;
  return res.headers.getSetCookie().flatMap((line) => {
    const [pair = '', ...attributes] = line.split(';');
    const at = pair.indexOf('=');
    if (at <= 0) return [];
    return [{ name: pair.slice(0, at).trim(), value: pair.slice(at + 1).trim(), domain, path: '/', secure: hasAttribute(attributes, 'secure'), httpOnly: hasAttribute(attributes, 'httponly') }];
  });
}

/**
 * Signs `persona` in on `origin`. Returns no cookie when the app mounts no QA routes (404), so
 * the run goes on signed out. Throws `qa.ssr.session` on any other refusal.
 */
export async function webSession(origin: string, persona: string, fetcher: typeof fetch = fetch): Promise<SessionCookie[] | undefined> {
  const res = await fetcher(`${origin}${QA_SESSION_PATH}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ persona }) });
  if (res.status === 404) return undefined;
  if (!res.ok) {
    const body = await res.text();
    throw new LaunchwrightError('qa.ssr.session', `${QA_SESSION_PATH} refused persona ${persona} with ${res.status}: ${body.slice(0, 200)}`, { context: { persona, status: res.status } });
  }
  return sessionCookies(res, origin);
}
