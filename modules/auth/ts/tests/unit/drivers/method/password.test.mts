// The legacy hash reader: `scrypt$<hex salt>$<hex hash>` with the Node default
// cost signs in, and the method rehashes it at that sign-in.
import { randomBytes, scryptSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashPassword, isLegacyHash, PasswordMethod, verifyPassword } from '../../../../src/index.mts';
import { TEST_TENANT, testMethodContext } from '../../../../src/testing/index.mts';

/** A hash in the legacy layout. */
function legacyHash(password: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(password, salt, 64).toString('hex')}`;
}

describe('PasswordMethod with a legacy hash', () => {
  it('signs in with the right password and rehashes in the current layout', async () => {
    const method = new PasswordMethod({ N: 1024 });
    const ctx = testMethodContext();
    ctx.store.passwords.set(`${TEST_TENANT}:ada@example.com`, legacyHash('correct horse battery'));
    const identity = await method.verify({ email: 'ada@example.com', password: 'correct horse battery' }, ctx);
    expect(identity).toEqual({ provider: 'password', subject: 'ada@example.com', email: 'ada@example.com', emailVerified: false });
    const stored = ctx.store.passwords.get(`${TEST_TENANT}:ada@example.com`) ?? '';
    expect(isLegacyHash(stored)).toBe(false);
    expect(stored.startsWith('scrypt$1024$8$1$')).toBe(true);
    expect(await verifyPassword('correct horse battery', stored)).toBe(true);
  });

  it('refuses a wrong password and keeps the legacy hash', async () => {
    const method = new PasswordMethod({ N: 1024 });
    const ctx = testMethodContext();
    const legacy = legacyHash('correct horse battery');
    ctx.store.passwords.set(`${TEST_TENANT}:ada@example.com`, legacy);
    await expect(method.verify({ email: 'ada@example.com', password: 'wrong horse' }, ctx)).rejects.toMatchObject({ status: 401, code: 'auth.credentials.invalid' });
    expect(ctx.store.passwords.get(`${TEST_TENANT}:ada@example.com`)).toBe(legacy);
  });
});

describe('PasswordMethod with nameDomain', () => {
  const PASSWORD = 'correct horse battery';

  async function withHash(address: string): Promise<ReturnType<typeof testMethodContext>> {
    const ctx = testMethodContext();
    ctx.store.passwords.set(`${TEST_TENANT}:${address}`, await hashPassword(PASSWORD, { N: 1024, r: 8, p: 1, keyLength: 64 }));
    return ctx;
  }

  it('signs in a user name as <name>@<nameDomain>, with the full address as the rate key', async () => {
    const method = new PasswordMethod({ N: 1024, nameDomain: 'operators.invalid' });
    const ctx = await withHash('admin@operators.invalid');
    const identity = await method.verify({ email: ' Admin ', password: PASSWORD }, ctx);
    expect(identity).toEqual({ provider: 'password', subject: 'admin@operators.invalid', email: 'admin@operators.invalid', emailVerified: false });
    expect([...ctx.hits.keys()]).toContain('password.email:admin@operators.invalid');
  });

  it('keeps a value with @ as the address', async () => {
    const method = new PasswordMethod({ N: 1024, nameDomain: 'operators.invalid' });
    const ctx = await withHash('ada@example.com');
    expect(await method.verify({ email: 'ada@example.com', password: PASSWORD }, ctx)).toMatchObject({ subject: 'ada@example.com' });
  });

  it('refuses a value that is no user name with 400 auth.input.invalid', async () => {
    const method = new PasswordMethod({ N: 1024, nameDomain: 'operators.invalid' });
    for (const email of ['ad min', '-admin', 'a'.repeat(65), 'admin!']) {
      await expect(method.verify({ email, password: PASSWORD }, testMethodContext())).rejects.toMatchObject({ status: 400, code: 'auth.input.invalid' });
    }
  });

  it('refuses a user name without nameDomain, as before', async () => {
    const method = new PasswordMethod({ N: 1024 });
    await expect(method.verify({ email: 'admin', password: PASSWORD }, await withHash('admin@operators.invalid'))).rejects.toMatchObject({
      status: 400,
      code: 'auth.input.invalid',
    });
    expect(method.addressOf('Ada@Example.com')).toBe('ada@example.com');
  });

  it('refuses a nameDomain that is no domain name', () => {
    expect(() => new PasswordMethod({ nameDomain: 'not a domain' })).toThrow();
    expect(() => new PasswordMethod({ nameDomain: 'Operators.invalid' })).toThrow();
  });
});
