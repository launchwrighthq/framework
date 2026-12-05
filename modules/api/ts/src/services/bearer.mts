// The limit of bearers that fail (config `api.badBearer`), per client address. A caller over the
// limit is refused before its bearer is checked, so the answer cannot tell a good bearer from a bad
// one. Only a failed bearer counts. The count lives in the `ratelimit` store, so every replica
// sees one block.
import { HttpError, isRateSpec, RATE_POLICIES, type RatePolicies, type RequestContext } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The route name of the inline policy. `RatePolicies.inline` names the policy `inline:<route>`. */
const ROUTE = 'api.bad-bearer';
const INLINE_POLICY = `inline:${ROUTE}`;

function addressOf(ctx: RequestContext): string {
  return ctx.ip ?? ctx.remoteAddr ?? 'unknown';
}

function refused(retryAfterSec: number): HttpError {
  return new HttpError(429, 'api.rate.limited', 'Too many invalid keys or tokens from this address', { headers: { 'retry-after': String(Math.max(1, retryAfterSec)) } });
}

/** The policies and the policy name of `spec`. An inline rate becomes the policy `inline:api.bad-bearer`. */
function policyOf(ctx: RequestContext, spec: string): { policies: RatePolicies; name: string } {
  const policies = ctx.container.has(RATE_POLICIES) ? ctx.get(RATE_POLICIES) : undefined;
  if (isRateSpec(spec)) {
    if (policies?.inline === undefined) {
      throw new LaunchwrightError('api.rate.store', `api.badBearer "${spec}" needs the ratelimit module, so that every replica counts in one store.`, { context: { policy: spec } });
    }
    // Fail closed, as the auth.* policies do: a store outage must not open key guessing.
    if (!policies.has(INLINE_POLICY)) policies.inline(spec, ROUTE, { onStoreError: 'deny' });
    return { policies, name: INLINE_POLICY };
  }
  if (policies === undefined || !policies.has(spec)) {
    throw new LaunchwrightError('api.rate.policy', `api.badBearer "${spec}" is not a rate such as 30/15min, and no ratelimit policy has this name.`, { context: { policy: spec } });
  }
  return { policies, name: spec };
}

/** Refuses with 429 `api.rate.limited` when the address is over `spec`. */
export async function checkBadBearer(ctx: RequestContext, spec: string | undefined): Promise<void> {
  if (spec === undefined) return;
  const ip = addressOf(ctx);
  const { policies, name } = policyOf(ctx, spec);
  const state = await policies.peek(name, { ip, 'api-key': `ip:${ip}`, route: 'bad-bearer' });
  if (state.remaining <= 0) throw refused(Math.ceil(state.retryAfterMs / 1000));
}

/** Counts one failed bearer of the address against `spec`. */
export async function countBadBearer(ctx: RequestContext, spec: string | undefined): Promise<void> {
  if (spec === undefined) return;
  const ip = addressOf(ctx);
  const { policies, name } = policyOf(ctx, spec);
  await policies.take(name, { ip, 'api-key': `ip:${ip}`, route: 'bad-bearer' });
}
