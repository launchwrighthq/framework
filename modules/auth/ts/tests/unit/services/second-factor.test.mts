import { routes } from '@launchwrighthq/http';
import { CACHE } from '@launchwrighthq/cache';
import { afterEach, describe, expect, it } from 'vitest';
import { actorOf } from '../../../src/http/handlers.mts';
import { AUTH, AUTH_ACTIVITY, AUTH_SECOND_FACTORS, requireStepUp, SESSIONS, type StepUpOptions, USERS } from '../../../src/index.mts';
import { FakeSecondFactor } from '../../../src/testing/index.mts';
import { Jar, TENANT, type TestApp, testApp } from '../../support/app.mts';

const PASSWORD_HEADER = 'x-second-factor-password';

let t: TestApp;

afterEach(async () => {
  await t.close();
});

/** An app with `GET /guarded`, which asks for the step-up with `opts`, and a signed-in user with the factor on. */
async function guarded(opts: StepUpOptions, password?: string): Promise<{ jar: Jar; userId: string }> {
  const table = routes((r) =>
    r.group({ auth: 'session' }, (g) =>
      g.get('/guarded', async ({ ctx }) => {
        await requireStepUp(ctx, actorOf(ctx), { factors: ctx.get(AUTH).factors, cache: () => ctx.get(CACHE) }, opts);
        return { ok: true };
      }),
    ),
  );
  t = await testApp({ auth: { secondFactor: { default: 'fake' } }, tables: [table] });
  const user = await t.app.get(USERS).create(TENANT, { email: 'ada@example.com' });
  const { token } = await t.app.get(SESSIONS).create({ tenantId: TENANT, userId: user.id, method: 'test', place: {} });
  (t.app.get(AUTH_SECOND_FACTORS).driver() as FakeSecondFactor).enable(user.id, '246810', password);
  const jar = new Jar();
  jar.cookies.set('__Host-lw_session', token);
  return { jar, userId: user.id };
}

async function refusal(res: Response): Promise<{ status: number; error: Record<string, unknown> }> {
  return { status: res.status, error: ((await res.json()) as { error: Record<string, unknown> }).error };
}

const passwordProof: StepUpOptions['proof'] = (ctx) => {
  const password = ctx.req.headers.get(PASSWORD_HEADER);
  return password === null ? null : { password };
};

describe('requireStepUp', () => {
  it('gives the driver the password that the proof option reads', async () => {
    const { jar } = await guarded({ holdMs: 0, proof: passwordProof }, 'right horse');
    expect((await jar.get(t, '/guarded', { 'x-second-factor': '246810', [PASSWORD_HEADER]: 'wrong horse' })).status).toBe(403);
    expect((await jar.get(t, '/guarded', { 'x-second-factor': '246810', [PASSWORD_HEADER]: 'right horse' })).status).toBe(200);
  });

  it('asks again with the extra fields when the proof option finds no password', async () => {
    const { jar } = await guarded({ holdMs: 0, proof: passwordProof, fields: { password: true } }, 'right horse');
    const res = await jar.get(t, '/guarded', { 'x-second-factor': '246810' });
    expect(res.headers.get('x-lw-step-up')).toBe('fake');
    expect(await refusal(res)).toEqual({ status: 403, error: { code: 'auth.step-up.required', message: 'This action needs your second factor', password: true } });
  });

  it('refuses a code without the proof option with auth.step-up.invalid', async () => {
    const { jar } = await guarded({ holdMs: 0 }, 'right horse');
    const res = await jar.get(t, '/guarded', { 'x-second-factor': '246810', [PASSWORD_HEADER]: 'right horse' });
    expect((await refusal(res)).error.code).toBe('auth.step-up.invalid');
  });

  it('locks the user past the limit with 429 and writes locked', async () => {
    const { jar, userId } = await guarded({ holdMs: 0, limit: '2/1h' });
    for (let i = 0; i < 2; i++) expect((await jar.get(t, '/guarded', { 'x-second-factor': '111111' })).status).toBe(403);
    const locked = await jar.get(t, '/guarded', { 'x-second-factor': '246810' });
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(((await locked.json()) as { error: { code: string } }).error.code).toBe('auth.rate.limited');
    const kinds = (await t.app.get(AUTH_ACTIVITY).list(TENANT, userId, { limit: 5 })).map((e) => e.kind);
    expect(kinds).toEqual(['locked']);
  });

  it('counts no attempt without a code, so the required answer never locks', async () => {
    const { jar } = await guarded({ holdMs: 0, limit: '1/1h' });
    for (let i = 0; i < 3; i++) expect((await refusal(await jar.get(t, '/guarded'))).error.code).toBe('auth.step-up.required');
    expect((await jar.get(t, '/guarded', { 'x-second-factor': '246810' })).status).toBe(200);
  });
});
