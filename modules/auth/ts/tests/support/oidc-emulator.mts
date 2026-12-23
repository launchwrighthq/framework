// An OIDC provider in memory: a JWKS endpoint and a token endpoint behind a `fetch` function.
// The token answer has the shape of fixtures/oidc/google-token.json. Keys are made per run,
// so the repository holds no private key.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { seededRandom } from '@launchwrighthq/testing';
import { exportJWK, generateKeyPair, type JWK, SignJWT } from 'jose';

export interface Emulator {
  fetch: typeof fetch;
  /** Signs an ID token with the current key. */
  sign(claims: Record<string, unknown>, opts?: { kid?: string; iatOffsetSeconds?: number; issuer?: string; audience?: string }): Promise<string>;
  /** Registers an authorization code that gives an ID token with `claims` plus the nonce of the authorize URL. */
  authorize(redirect: string, claims: Record<string, unknown>): string;
  /** Replaces the signing key, as a provider does in a rotation. */
  rotate(): Promise<void>;
  /** Requests to the token endpoint, as form fields. */
  tokenRequests: URLSearchParams[];
  /** The `authorization` header of each token request, or undefined when it carried none. */
  tokenAuth: (string | undefined)[];
  jwksFetches: number;
}

const tokenShape = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'fixtures', 'oidc', 'google-token.json'), 'utf8')) as Record<string, unknown>;

export async function emulateOidc(opts: { issuer: string; clientId: string; tokenUrl: string; jwksUrl: string; alg?: 'RS256' | 'ES256' }): Promise<Emulator> {
  const alg = opts.alg ?? 'RS256';
  const random = seededRandom();
  let key = await generateKeyPair(alg);
  let kid = 'k1';
  const jwks: JWK[] = [];
  const publish = async (): Promise<void> => {
    jwks.push({ ...(await exportJWK(key.publicKey)), kid, alg, use: 'sig' });
  };
  await publish();
  const codes = new Map<string, { claims: Record<string, unknown>; challenge: string }>();
  const emu: Emulator = {
    tokenRequests: [],
    tokenAuth: [],
    jwksFetches: 0,
    async sign(claims, o = {}) {
      const now = Math.floor(Date.now() / 1000) + (o.iatOffsetSeconds ?? 0);
      return new SignJWT(claims)
        .setProtectedHeader({ alg, kid: o.kid ?? kid })
        .setIssuer(o.issuer ?? opts.issuer)
        .setAudience(o.audience ?? opts.clientId)
        .setIssuedAt(now)
        .setExpirationTime(now + 600)
        .sign(key.privateKey);
    },
    authorize(redirect, claims) {
      const url = new URL(redirect);
      const code = `code-${codes.size + 1}-${random().toString(36).slice(2)}`;
      codes.set(code, { claims: { ...claims, nonce: url.searchParams.get('nonce') }, challenge: url.searchParams.get('code_challenge') ?? '' });
      return code;
    },
    async rotate() {
      key = await generateKeyPair(alg);
      kid = `k${jwks.length + 1}`;
      await publish();
    },
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (init?.redirect !== 'manual') throw new Error('provider calls must set redirect: manual');
      if (url === opts.jwksUrl) {
        emu.jwksFetches += 1;
        return Response.json({ keys: jwks });
      }
      if (url === opts.tokenUrl) {
        const form = new URLSearchParams(String(init.body));
        emu.tokenRequests.push(form);
        emu.tokenAuth.push((init.headers as Record<string, string> | undefined)?.authorization);
        const entry = codes.get(form.get('code') ?? '');
        if (entry === undefined) return Response.json({ error: 'invalid_grant' }, { status: 400 });
        codes.delete(form.get('code') ?? '');
        const challenge = createHash('sha256')
          .update(form.get('code_verifier') ?? '')
          .digest('base64url');
        if (challenge !== entry.challenge) return Response.json({ error: 'invalid_grant', error_description: 'PKCE' }, { status: 400 });
        return Response.json({ ...tokenShape, id_token: await emu.sign(entry.claims) });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch,
  };
  return emu;
}
