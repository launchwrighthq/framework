// The visitor whose referral a new user keeps. A sign-up can end in another browser than it
// started in: an email code or a magic link opens elsewhere, and "Continue in Telegram" ends in the
// Mini App. Each of them names the visitor that started it.
import { type Db, withTx } from '@launchwrighthq/db';
import type { AuthConfig } from '../config.mts';
import type { VerifiedIdentity } from '../drivers/method/contract.mts';
import type { AuthDeps, SignInRequest } from './auth.mts';
import { askedForCode } from './challenges.mts';
import type { VisitorRow } from './visitors.mts';

const PLACE = '{token}';

/** The "Continue in Telegram" URL template of a request: `auth.handoff.telegram`, a string or a function of the request. */
export async function telegramHandoff(config: Pick<AuthConfig, 'handoff'>, req: SignInRequest): Promise<string | undefined> {
  const { telegram } = config.handoff;
  return typeof telegram === 'function' ? req.telegramHandoff?.() : telegram;
}

/** The token in the start parameter of a launch, by the `startapp` value of the template `auth.handoff.telegram`. */
export function startParamToken(template: string | undefined, startParam: string): string | undefined {
  if (template === undefined || !URL.canParse(template)) return undefined;
  const value = new URL(template).searchParams.get('startapp') ?? '';
  const at = value.indexOf(PLACE);
  const before = value.slice(0, at);
  const after = value.slice(at + PLACE.length);
  if (at < 0 || startParam.length <= before.length + after.length || !startParam.startsWith(before) || !startParam.endsWith(after)) return undefined;
  return startParam.slice(before.length, startParam.length - after.length);
}

/**
 * The visitor of a new user, read in `tx`. The visitor of a live "Continue in Telegram" token counts
 * first, then the visitor of the request, then the visitor that asked for the code or the link. The
 * first one with a referral wins, so a code that a stranger asked for never replaces the referral of
 * the browser that signs up. A request whose visitor asked for a code or a link too counts alone
 * against the other browser. Without a referral the first one that exists counts. A visitor of
 * another user gives nothing to a sign-up in another browser. `template` is the URL of `telegramHandoff`.
 */
export async function signUpVisitor(deps: Pick<AuthDeps, 'visitors' | 'linkTokens'>, tx: Db, req: SignInRequest, identity: VerifiedIdentity, template: string | undefined): Promise<string | null> {
  const visitors = withTx(deps.visitors, tx);
  const free = async (id: string | null | undefined): Promise<VisitorRow | undefined> => {
    const row = id == null ? undefined : await visitors.get(req.tenantId, id);
    return row?.userId === null ? row : undefined;
  };
  const token = identity.startParam === undefined ? undefined : startParamToken(template, identity.startParam);
  const handoff = token === undefined ? null : await withTx(deps.linkTokens, tx).peek(req.tenantId, token, 'visitor-sign-in');
  const own = req.visitorCookie === undefined ? undefined : await visitors.find(req.tenantId, req.visitorCookie);
  const other = own === undefined || identity.email === undefined || !(await askedForCode(tx, req.tenantId, identity.email, own.id)) ? await free(identity.visitorId) : undefined;
  const found = [await free(handoff?.visitorId), own, other].filter((v) => v !== undefined);
  return (found.find((v) => v.referral !== null) ?? found[0])?.id ?? null;
}
