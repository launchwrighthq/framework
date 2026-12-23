// The facts that a method gives beside the identity. No table holds them. Over a second factor and a
// redirect they travel in a signed cookie of the browser that signs in.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { MethodFacts } from '../drivers/method/contract.mts';
import { signValue, verifySigned } from './crypto.mts';

/** The largest JSON form of the facts, in bytes. A cookie has room for 4096 bytes in all. */
export const MAX_FACTS_BYTES = 2048;

/** Throws `auth.method.facts` for facts that no cookie can carry. */
export function assertFacts(method: string, facts: MethodFacts | undefined): void {
  if (facts === undefined) return;
  const bytes = Buffer.byteLength(JSON.stringify(facts), 'utf8');
  if (bytes > MAX_FACTS_BYTES) {
    throw new LaunchwrightError('auth.method.facts', `The facts of sign-in method "${method}" have ${bytes} bytes. The limit is ${MAX_FACTS_BYTES}.`, { context: { method, bytes } });
  }
}

/** The base64url form of the facts, or an empty string for none. */
export function encodeFacts(facts: MethodFacts | undefined): string {
  return facts === undefined ? '' : Buffer.from(JSON.stringify(facts), 'utf8').toString('base64url');
}

/** The facts of `encodeFacts`. Call it only on a value whose signature passed. */
export function decodeFacts(text: string | undefined): MethodFacts | undefined {
  return text === undefined || text === '' ? undefined : (JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) as MethodFacts);
}

/** The value of the facts cookie: the facts of one session, signed. */
export function signFacts(secret: string, sessionId: string, facts: MethodFacts): string {
  return signValue(secret, ['facts', sessionId, encodeFacts(facts)].join('~'));
}

/** The facts of a facts cookie, or undefined for a bad signature and for another session. */
export function factsOfSession(secret: string, cookie: string | undefined, sessionId: string): MethodFacts | undefined {
  const [tag, id, facts] = (cookie === undefined ? null : verifySigned(secret, cookie))?.split('~') ?? [];
  return tag === 'facts' && id === sessionId ? decodeFacts(facts) : undefined;
}
