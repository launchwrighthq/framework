import { BaseDriver, z } from '@launchwrighthq/kernel';
import { randomToken } from '../../services/crypto.mts';
import { invalidCredentials, parseInput } from '../../services/errors.mts';
import { type AuthMethod, METHOD_SPEC_VERSION, type StartResult, type VerifiedIdentity } from './contract.mts';

/** Config of the `fake` method. `provider` is the provider name of its identities. */
export const fakeMethodConfig = z.strictObject({ provider: z.string().min(1).default('fake') });

const identityInput = z.object({
  subject: z.string().min(1),
  email: z.string().optional(),
  emailVerified: z.boolean().optional(),
  displayName: z.string().optional(),
  locale: z.string().optional(),
});
const verifyInput = z.object({ token: z.string().min(1) });

/**
 * A method for tests. `issue(identity)` (or `start(identity)`, which gives the token in `carry`)
 * makes a one-time token; `verify({ token })` gives the identity once. An unknown token gives 401.
 */
export class FakeMethod extends BaseDriver implements AuthMethod {
  private readonly tokens = new Map<string, VerifiedIdentity>();
  readonly provider: string;

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', METHOD_SPEC_VERSION, ['start', 'single-use']);
    this.provider = fakeMethodConfig.parse(cfg).provider;
  }

  /** A one-time token for the identity. */
  issue(identity: Omit<VerifiedIdentity, 'provider'>): string {
    const token = randomToken(16);
    this.tokens.set(token, { provider: this.provider, ...identity });
    return token;
  }

  async start(input: unknown): Promise<StartResult> {
    const { subject, ...rest } = parseInput(identityInput, input);
    const identity: Omit<VerifiedIdentity, 'provider'> = { subject };
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) Object.assign(identity, { [k]: v });
    return { sent: true, carry: { token: this.issue(identity) } };
  }

  async verify(input: unknown): Promise<VerifiedIdentity> {
    const { token } = parseInput(verifyInput, input);
    const identity = this.tokens.get(token);
    if (identity === undefined) throw invalidCredentials();
    this.tokens.delete(token);
    return identity;
  }
}
