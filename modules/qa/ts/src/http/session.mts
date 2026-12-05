// `POST /__qa/session {persona}`: signs a seeded persona in on the web surface. It
// issues a session through the `auth` service for the user of account `qa:<persona>`, then asks
// the session route (config `qa.sessionRoute`, default the `auth` route `session.current`) which
// user the new cookie opens. The answer must be the user that the QA world seeded.
import { request } from 'node:http';
import { CONFIG } from '@launchwrighthq/kernel';
import { isLoopbackHost, personaIds, QA_PROVIDER, qaAccountId } from '@launchwrighthq/qa-engine/world';
import { type HandlerArgs, loadAuth, loadHttp } from '../services/peers.mts';
import type { QaConfig } from '../config.mts';
import { seededUser } from './persona.mts';

/** The body of a persona sign-in. The response also carries the session cookie. */
export interface QaSessionBody {
  persona: string;
  accountId: string;
  userId: string;
  telegramId: number;
}

/** Why the session route answer is not the seeded persona, or null when it is. */
function sessionProblem(persona: string, expectedUserId: string, seen: unknown): string | null {
  if (typeof seen === 'string' && seen === expectedUserId) return null;
  return `The sign-in opens user ${String(seen)}, not user ${expectedUserId} of ${qaAccountId(persona)}. Seed the QA world again with \`lw qa world reset\``;
}

/** The user that a session route answers: `userId`, `user.id` or `session.userId`. */
function userIdOf(body: unknown): unknown {
  const b = (body ?? {}) as { userId?: unknown; user?: { id?: unknown }; session?: { userId?: unknown } };
  return b.userId ?? b.user?.id ?? b.session?.userId;
}

/**
 * A GET over node:http on loopback, with no keep-alive socket and no timer that outlives it. It fails
 * when no answer comes in `timeoutMs` (config `qa.sessionCheckTimeoutMs`).
 */
export function loopbackGet(url: string, headers: Record<string, string>, timeoutMs: number): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers, agent: false, timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 502, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error(`no answer in ${timeoutMs} ms`)));
    req.on('error', reject);
    req.end();
  });
}

async function askSessionRoute(url: string, cookie: string, timeoutMs: number): Promise<unknown> {
  const { HttpError } = await loadHttp();
  const path = new URL(url).pathname;
  let res: { status: number; text: string };
  try {
    res = await loopbackGet(url, { cookie, accept: 'application/json' }, timeoutMs);
  } catch (cause) {
    throw new HttpError(502, 'qa.session.check', `The session route ${path} did not answer.`, { cause });
  }
  if (res.status < 200 || res.status > 299) throw new HttpError(502, 'qa.session.check', `The session route ${path} answered ${res.status} for the new session. Check config qa.sessionRoute.`);
  try {
    return userIdOf(JSON.parse(res.text));
  } catch (cause) {
    throw new HttpError(502, 'qa.session.check', `The session route ${path} did not answer JSON.`, { cause });
  }
}

export async function startSession({ ctx, input }: HandlerArgs<{ persona?: unknown }>): Promise<Response> {
  const { HttpError } = await loadHttp();
  const persona = typeof input?.persona === 'string' ? input.persona : '';
  // The check sends the new session cookie to this origin, so the origin must be this machine.
  if (!isLoopbackHost(ctx.url.hostname)) throw new HttpError(403, 'qa.session.origin', 'Call /__qa/session on a loopback address of the QA API.');
  const { userId, tenantId } = await seededUser(ctx, persona);
  const auth = await loadAuth();
  const sessions = ctx.get(auth.SESSIONS);
  const { token, session } = await sessions.create({ tenantId, userId, method: QA_PROVIDER, place: auth.placeOf(ctx.req, ctx.ip) });
  const { sessionRoute, sessionCheckTimeoutMs } = ctx.get(CONFIG).section<QaConfig>('qa');
  const seen = await askSessionRoute(new URL(sessionRoute, ctx.url.origin).toString(), `${sessions.settings.cookie}=${token}`, sessionCheckTimeoutMs);
  const problem = sessionProblem(persona, userId, seen);
  if (problem) throw new HttpError(409, 'qa.session.mismatch', problem);
  const ids = personaIds(persona);
  const body: QaSessionBody = { persona, accountId: ids.accountId, userId, telegramId: ids.telegramId };
  return Response.json(body, { headers: { 'set-cookie': sessions.cookie(token, session) } });
}
