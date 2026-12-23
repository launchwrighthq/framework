// The URL of a handoff target. `handoff.start` and `link.start` share it.
import type { RequestContext } from '@launchwrighthq/http';
import type { HandoffTarget } from '../config.mts';
import { authError } from '../services/errors.mts';
import { AUTH } from '../tokens.mts';
import { signInRequest } from './handlers.mts';

/**
 * The URL maker of a target: `auth.handoff.<target>` (a string, or a function of the request), else
 * the default of the origin. Without a URL it throws 400 `auth.handoff.target`, so a caller asks
 * for it before it mints the token.
 */
export async function handoffUrl(ctx: RequestContext, target: HandoffTarget): Promise<(token: string) => string> {
  const { origin } = signInRequest(ctx);
  const configured = ctx.get(AUTH).config.handoff[target];
  const defaults = { web: `${origin}/?lw_login={token}`, pwa: `${origin}/?lw_claim={token}`, telegram: undefined, app: undefined };
  const template = (typeof configured === 'function' ? await configured(ctx, target) : configured) ?? defaults[target];
  if (template === undefined) throw authError(400, 'auth.handoff.target', `Config auth.handoff.${target} gives no URL`);
  return (token) => template.replace('{token}', encodeURIComponent(token));
}
