// The install secret: made once per install, kept in the store that the app gives.
import { describe, expect, it } from 'vitest';
import { INSTALL_SECRET_KEY, installSecret, type SecretStore } from '../../../src/index.mts';

function store(): SecretStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, get: async (key) => data.get(key) ?? null, set: async (key, value) => void data.set(key, value) };
}

describe('installSecret', () => {
  it('makes 32 random bytes at the first call and gives the same secret after that', async () => {
    const s = store();
    const secret = await installSecret(s);
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(s.data.get(INSTALL_SECRET_KEY)).toBe(secret);
    expect(await installSecret(s)).toBe(secret);
    expect(await installSecret(store())).not.toBe(secret);
  });

  it('gives two calls at the same time one secret', async () => {
    const s = store();
    const [a, b] = await Promise.all([installSecret(s), installSecret(s)]);
    expect(a).toBe(b);
  });

  it('reports a store that cannot keep the secret', async () => {
    const full: SecretStore = {
      get: () => null,
      set: () => {
        throw new Error('the keychain is locked');
      },
    };
    await expect(installSecret(full)).rejects.toThrow('the keychain is locked');
  });
});
