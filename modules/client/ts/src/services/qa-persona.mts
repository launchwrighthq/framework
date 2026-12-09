// The QA persona launch of the dev fake Telegram host. `?qa=<persona>` on a dev
// Mini App address signs the launch for the persona's Telegram id, strips `?qa=` before the app
// bundle runs, and refuses a persona that the QA world did not seed. Dev only: every code path
// here carries the marker `lw-qa-dev-only`, and a production build must not contain it.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

/** The string that marks dev-only QA code. `lw qa check` fails a production build that holds it. */
export const QA_DEV_MARKER = 'lw-qa-dev-only';

/** The query parameter that names a QA persona. */
export const QA_PERSONA_PARAM = 'qa';

/**
 * The default session route of the Mini App persona check: the `telegram.initdata` route of
 * `auth`, which signs the `initData` in and answers the user id. Config `qa.miniappSessionRoute`
 * has the same default.
 */
export const QA_SESSION_PATH = '/auth/telegram/initdata';

/** The dev-only QA route that answers the user of a seeded persona: `GET /__qa/persona/<id>`. */
export const QA_PERSONA_PATH = '/__qa/persona';

/** The first Telegram id of the QA block, far below real user ids. */
export const QA_TELEGRAM_ID_BASE = 900_000_000;

/** The size of the QA block of Telegram ids. */
export const QA_TELEGRAM_ID_SPAN = 1_000_000;

/** The budget of each call of the persona check: the default of option `qa.timeoutMs` of `devTelegramHost`. */
export const QA_SESSION_TIMEOUT_MS = 10_000;

/**
 * The Telegram id of a QA persona: FNV-1a (32 bit) over the persona id, folded into
 * `900_000_000 + hash % 1_000_000`. The QA world seeds the same id, so a pure function of the name
 * keeps the launch and the seed in step. The `qa` module imports this function from here.
 */
export function qaTelegramId(persona: string): number {
  if (persona.length === 0) throw new LaunchwrightError('client.qa.persona', 'qaTelegramId needs a persona id');
  let hash = 0x811c9dc5;
  for (let i = 0; i < persona.length; i += 1) {
    hash ^= persona.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return QA_TELEGRAM_ID_BASE + (hash % QA_TELEGRAM_ID_SPAN);
}

/** The account id that the QA world gives a persona. */
export function qaAccountId(persona: string): string {
  return `qa:${persona}`;
}

/** The persona that an address names, or null. An empty `?qa=` names none. */
export function personaInUrl(url: string | undefined): string | null {
  if (url === undefined) return null;
  return new URL(url, 'http://dev.invalid').searchParams.get(QA_PERSONA_PARAM) || null;
}

/** Why a text cannot be a persona id, or null when it can. */
export function personaProblem(persona: string): string | null {
  if (persona.length > 64) return 'A persona id has 64 characters at most';
  return /^[a-z0-9][a-z0-9.-]*$/.test(persona) ? null : 'A persona id has lowercase letters, digits, dots and hyphens, for example plan-expiring';
}

/** The Telegram user of a persona launch. The name says which persona a screenshot shows. */
export function qaLaunchUser(persona: string): { id: number; first_name: string; last_name: string; username: string } {
  return { id: qaTelegramId(persona), first_name: 'QA', last_name: persona, username: `qa_${persona.replace(/[^a-z0-9]+/g, '_')}` };
}

/**
 * The persona boot script. It runs first in `<head>`, before the app bundle, and removes `?qa=`
 * from the address with `history.replaceState`, so no component can read it and Back does not
 * launch the persona again. `window.__lwQaPersona` holds the marker and the result.
 */
export function qaBootScript(persona: string): string {
  const param = JSON.stringify(QA_PERSONA_PARAM);
  return `(function(){var diag={marker:${JSON.stringify(QA_DEV_MARKER)},persona:${JSON.stringify(persona)},stripped:false};window.__lwQaPersona=diag;try{var url=new URL(window.location.href);if(url.searchParams.has(${param})){url.searchParams.delete(${param});window.history.replaceState(window.history.state,'',url.pathname+url.search+url.hash);diag.stripped=true;}}catch(e){diag.error=String(e);console.error('[launchwright] The QA persona script could not remove ?qa= from the address',e);}})();`;
}

const escapeText = (text: string): string => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The page that a refused persona launch gets instead of the app, so the app never boots. */
export function qaRefusalPage(persona: string, reason: string): string {
  return `<!doctype html>
<html lang="en" data-qa-persona-refused="${QA_DEV_MARKER}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>QA persona refused</title></head>
<body style="margin:0;padding:32px;font:16px/1.5 system-ui,sans-serif">
<h1 style="font-size:20px;margin:0 0 12px">QA persona refused</h1>
<p role="alert"><code>?${QA_PERSONA_PARAM}=${escapeText(persona)}</code>: ${escapeText(reason)}</p>
</body>
</html>
`;
}

export interface QaPersonaCheck {
  /** The origin of the dev API, for example `http://127.0.0.1:9101`. */
  apiOrigin: string;
  /** The Mini App session route. Default `/auth/telegram/initdata` (`QA_SESSION_PATH`). */
  sessionPath?: string;
  /** The `fetch` of the check. Default the global `fetch`. */
  fetch?: typeof fetch;
  /** The budget of each call in milliseconds. Default `QA_SESSION_TIMEOUT_MS`. */
  timeoutMs?: number;
}

/** What a session route answers about the user that a sign-in opened. */
export interface QaSessionAnswer {
  userId?: unknown;
  /** True when the sign-in created the user, so the QA world holds no account for the persona. */
  created?: unknown;
}

/** Why a session route answer is not the seeded persona. */
export interface QaSessionProblem {
  kind: 'created' | 'mismatch';
  message: string;
}

/**
 * The one comparison of both persona checks (the web route `POST /__qa/session` and the Mini App
 * launch): the session route must open the user that `GET /__qa/persona/<id>` names for the
 * persona. Null when it does. A sign-in for an unseeded Telegram id does not fail on the server:
 * it creates a user, so the check compares the id and reads `created` only for the message.
 */
export function qaSessionProblem(persona: string, expectedUserId: string, answer: QaSessionAnswer): QaSessionProblem | null {
  if (typeof answer.userId === 'string' && answer.userId === expectedUserId) return null;
  const account = qaAccountId(persona);
  if (answer.created === true) {
    return { kind: 'created', message: `The sign-in created a new user instead of opening ${account}. Seed the QA world again with \`lw qa world reset\`` };
  }
  return { kind: 'mismatch', message: `The sign-in opens user ${String(answer.userId)}, not user ${expectedUserId} of ${account}. Seed the QA world again with \`lw qa world reset\`` };
}

async function fetchJson(check: QaPersonaCheck, url: string, init: RequestInit, what: string, context: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  const fetchFn = check.fetch ?? fetch;
  // A timer that the call clears, so no timer outlives the check.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), check.timeoutMs ?? QA_SESSION_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await fetchFn(url, { ...init, signal: abort.signal });
    } catch (err) {
      throw new LaunchwrightError('client.qa.session', `${what} failed. The dev API must run at ${new URL(url).origin}`, { cause: err, context });
    }
    if (!response.ok) {
      await response.body?.cancel();
      return { status: response.status, body: null };
    }
    try {
      return { status: response.status, body: await response.json() };
    } catch (err) {
      throw new LaunchwrightError('client.qa.session', `${what} did not answer JSON`, { cause: err, context });
    }
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Refuses unless the launch opens the user that the QA world seeded. It reads that user from
 * `GET /__qa/persona/<id>`, posts the signed `initData` to the session route
 * (`Authorization: tma <initData>` and the body `{ initData }`), and compares the two user ids
 * with `qaSessionProblem`.
 */
export async function assertQaPersona(check: QaPersonaCheck, persona: string, initData: string): Promise<void> {
  const personaPath = `${QA_PERSONA_PATH}/${encodeURIComponent(persona)}`;
  const seeded = await fetchJson(check, `${check.apiOrigin}${personaPath}`, { headers: { accept: 'application/json' } }, `GET ${personaPath}`, { persona });
  if (seeded.status === 404) {
    throw new LaunchwrightError('client.qa.persona.unseeded', `The QA world holds no user for ${qaAccountId(persona)}. Seed the QA world with \`lw qa world reset\``, {
      context: { persona },
    });
  }
  const expected = (seeded.body as { userId?: unknown } | null)?.userId;
  if (seeded.status >= 300 || typeof expected !== 'string') {
    throw new LaunchwrightError('client.qa.session', `GET ${personaPath} answered ${seeded.status} without a userId. The dev API must mount the /__qa routes (qa.routes)`, {
      context: { persona, status: seeded.status },
    });
  }
  const path = check.sessionPath ?? QA_SESSION_PATH;
  const session = await fetchJson(
    check,
    `${check.apiOrigin}${path}`,
    { method: 'POST', headers: { authorization: `tma ${initData}`, 'content-type': 'application/json' }, body: JSON.stringify({ initData }) },
    `POST ${path}`,
    { persona, path },
  );
  if (session.status >= 300 || session.body === null) {
    throw new LaunchwrightError('client.qa.session', `POST ${path} answered ${session.status}`, { context: { persona, path, status: session.status } });
  }
  const answer = session.body as QaSessionAnswer;
  const problem = qaSessionProblem(persona, expected, answer);
  if (problem === null) return;
  throw new LaunchwrightError(problem.kind === 'created' ? 'client.qa.persona.unseeded' : 'client.qa.persona.mismatch', problem.message, {
    context: { persona, userId: answer.userId },
  });
}
