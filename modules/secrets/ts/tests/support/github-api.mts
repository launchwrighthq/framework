// An in-memory GitHub Actions secrets API for the store contract suite: the public key, PUT of a
// sealed secret and the paged list. It opens each sealed box with the fixture private key, so a
// test can read what the driver sent.
import { blake2b } from 'blakejs';
import nacl from 'tweetnacl';
import type { GithubFetch } from '../../src/index.mts';

/** The private key of the fixture repository key: 32 bytes of 5. */
export const GITHUB_KEYS = nacl.box.keyPair.fromSecretKey(Buffer.alloc(32, 5));

/** Opens a libsodium sealed box for the fixture key, as GitHub does. */
export function openForGithub(sealed: string): string {
  const raw = Buffer.from(sealed, 'base64');
  const ephemeral = raw.subarray(0, nacl.box.publicKeyLength);
  const nonce = blake2b(Buffer.concat([ephemeral, Buffer.from(GITHUB_KEYS.publicKey)]), undefined, nacl.box.nonceLength);
  const plain = nacl.box.open(raw.subarray(nacl.box.publicKeyLength), nonce, ephemeral, GITHUB_KEYS.secretKey);
  if (plain === null) throw new Error('github-api: the sealed box does not open');
  return Buffer.from(plain).toString('utf8');
}

export interface GithubApi {
  fetch: GithubFetch;
  values: Map<string, string>;
}

/** A fake API for `acme/shop` with the secrets of `seed`. A page holds `per_page` names. */
export function githubApi(seed: Record<string, string>): GithubApi {
  const values = new Map(Object.entries(seed));
  const base = 'https://api.github.com/repos/acme/shop/actions/secrets';
  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch: GithubFetch = async (url, init) => {
    if (init.headers.authorization !== 'Bearer fixture-gh-token') return json({ message: 'Bad credentials' }, 401);
    if (init.method === 'GET' && url === `${base}/public-key`) return json({ key_id: 'k1', key: Buffer.from(GITHUB_KEYS.publicKey).toString('base64') });
    const put = url.startsWith(`${base}/`) && init.method === 'PUT' ? decodeURIComponent(url.slice(base.length + 1)) : undefined;
    if (put !== undefined) {
      const body = JSON.parse(init.body ?? '{}') as { encrypted_value: string; key_id: string };
      if (body.key_id !== 'k1') return json({ message: 'bad key id' }, 422);
      const created = !values.has(put);
      values.set(put, openForGithub(body.encrypted_value));
      return new Response(null, { status: created ? 201 : 204 });
    }
    const list = /^.*\/secrets\?per_page=(\d+)&page=(\d+)$/.exec(url);
    if (init.method === 'GET' && url.startsWith(`${base}?`) && list) {
      const pageSize = Number(list[1]);
      const page = Number(list[2]);
      const names = [...values.keys()];
      const slice = names.slice((page - 1) * pageSize, page * pageSize);
      return json({ total_count: names.length, secrets: slice.map((name) => ({ name })) });
    }
    return json({ message: 'Not Found' }, 404);
  };
  return { fetch, values };
}
