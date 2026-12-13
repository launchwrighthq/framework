import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type FetchLike, readBody, requestJson } from './http.mts';

/** Error codes of the captcha `getBalance` protocol that mean the supplier refused the key. */
const REFUSED = new Set(['ERROR_KEY_DOES_NOT_EXIST', 'ERROR_KEY_DENIED_ACCESS', 'ERROR_IP_NOT_ALLOWED', 'ERROR_IP_BLOCKED']);

/** An error code that is safe to put in a message: upper case letters, digits and `_` only. */
const CODE = /^[A-Z0-9_]{1,64}$/;

const answer = z.object({ errorId: z.number(), errorCode: z.string().nullish(), balance: z.number().nullish() });

/**
 * Reads the USD balance with the `getBalance` method that CapSolver, 2Captcha and Anti-Captcha
 * share: `POST {"clientKey": <key>}`, answer `{"errorId": 0, "balance": <USD>}`. An `errorId`
 * above 0 carries `errorCode`. A refused key rejects with `ops.status.auth`, and any other code
 * with `ops.status.http`. The key travels in the body only, and no message holds it.
 */
export async function captchaBalance(fetchFn: FetchLike, supplier: string, url: string, clientKey: string): Promise<number> {
  const res = await requestJson(
    fetchFn,
    'status',
    supplier,
    { method: 'POST', url, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ clientKey }) },
    { allow: [400] },
  );
  const parsed = readBody(answer, res.body, 'status', supplier, 'getBalance');
  if (parsed.errorId !== 0) {
    const code = parsed.errorCode && CODE.test(parsed.errorCode) ? parsed.errorCode : 'an unknown error code';
    const refused = REFUSED.has(parsed.errorCode ?? '');
    throw new LaunchwrightError(refused ? 'ops.status.auth' : 'ops.status.http', `${supplier}: getBalance answered ${code}`, {
      context: { supplier, status: res.status },
    });
  }
  if (parsed.balance === undefined || parsed.balance === null) {
    throw new LaunchwrightError('ops.status.read', `${supplier}: getBalance answered no balance`, { context: { supplier } });
  }
  return parsed.balance;
}
