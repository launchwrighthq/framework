import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { ACTOR_HEADER, ACTOR_SIG_HEADER, actorHeaders, FORWARD_KEY_MIN } from '../../services/forward-sign.mts';
import { FORWARD_AUTH_SPEC_VERSION, type ForwardAuthDriver, type ForwardRequest } from './contract.mts';

/** The config of the `hmac` driver. The `http` provider fills `key` from `http.forward.key`. */
export const hmacForwardConfig = z.strictObject({ key: z.string().min(FORWARD_KEY_MIN).optional() });

/**
 * The signed actor header: `x-lw-actor` holds the actor and `x-lw-actor-sig` an HMAC-SHA256 of the
 * time, the method, the path and the actor. `launchwright.http` checks it in the app process.
 * Throws `http.forward.key` when the key is not set.
 */
export class HmacForwardAuth extends BaseDriver implements ForwardAuthDriver {
  readonly owned = [ACTOR_HEADER, ACTOR_SIG_HEADER];
  private readonly key: string;

  constructor(cfg: Record<string, unknown>) {
    super('hmac', FORWARD_AUTH_SPEC_VERSION, []);
    const { key } = hmacForwardConfig.parse(cfg);
    if (key === undefined) throw new LaunchwrightError('http.forward.key', 'http.forward.key is not set', { context: { key: 'http.forward.key' } });
    this.key = key;
  }

  headers(req: ForwardRequest): Record<string, string> {
    return actorHeaders(this.key, req.nowMs, req.method, req.path, req.actor);
  }
}
