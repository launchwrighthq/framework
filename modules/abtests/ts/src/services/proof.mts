// The signed proof of a group. The launch answer carries one proof per test:
// `<expiry seconds>.<mac>`, the MAC an HMAC-SHA256 over `test|subject|group|expiry` with a key
// derived from `abtests.secret`. An event that names a group must carry its proof.
import { createHmac } from 'node:crypto';
import { safeEqual } from '@launchwrighthq/kernel';

const LABEL = 'lw-abtests-group';

export class ProofSigner {
  private readonly key: Buffer;

  constructor(
    secret: string,
    private readonly ttlMs: number,
  ) {
    this.key = createHmac('sha256', LABEL).update(secret).digest();
  }

  private mac(test: string, subjectId: string, group: string, exp: number): string {
    return createHmac('sha256', this.key).update(`${test}|${subjectId}|${group}|${exp}`).digest('base64url').slice(0, 22);
  }

  /** The proof that `subjectId` drew `group` of `test`, valid `ttlMs` from `now`. */
  sign(test: string, subjectId: string, group: string, now: number): string {
    const exp = Math.floor((now + this.ttlMs) / 1000);
    return `${exp}.${this.mac(test, subjectId, group, exp)}`;
  }

  /** True when `proof` was signed for this subject, test and group and has not expired. Constant time on the MAC. */
  verify(test: string, subjectId: string, group: string, proof: string | undefined, now: number): boolean {
    const [expText, mac, extra] = proof?.split('.') ?? [];
    const exp = Number(expText);
    if (mac === undefined || extra !== undefined || !Number.isInteger(exp) || exp * 1000 < now) return false;
    return safeEqual(this.mac(test, subjectId, group, exp), mac);
  }
}
