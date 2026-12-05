import { createContainer } from '@launchwrighthq/kernel';
import { redirectTrap } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { CaptchaManager, FakeCaptchaVerifier, HcaptchaVerifier, TurnstileVerifier } from '../../../src/index.mts';
import { captchaTokens } from '../../../src/testing/index.mts';
import { loadFixture, recordedFetch } from '../../support/recorded.mts';

const IP = '198.51.100.23';

function turnstile(answer?: string, over: Record<string, unknown> = {}) {
  const fx = loadFixture('turnstile');
  const rec = recordedFetch(fx, answer);
  return { d: new TurnstileVerifier({ ...fx.config, ...over }, { fetch: rec.fetch }), calls: rec.calls, fx };
}

function hcaptcha(answer?: string, over: Record<string, unknown> = {}) {
  const fx = loadFixture('hcaptcha');
  const rec = recordedFetch(fx, answer);
  return { d: new HcaptchaVerifier({ ...fx.config, ...over }, { fetch: rec.fetch }), calls: rec.calls, fx };
}

describe('turnstile', () => {
  it('posts secret, response and remoteip as a form to siteverify', async () => {
    const { d, calls, fx } = turnstile();
    expect(await d.verify(captchaTokens.pass, IP)).toEqual({ ok: true, hostname: 'app.example.com' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: fx.url, method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(calls[0]?.form).toEqual({ secret: fx.config.secret, response: captchaTokens.pass, remoteip: IP });
  });

  it('leaves remoteip out without an ip', async () => {
    const { d, calls } = turnstile();
    await d.verify(captchaTokens.pass);
    expect(Object.keys(calls[0]?.form ?? {})).toEqual(['secret', 'response']);
  });

  it('calls no provider for an empty or too long token', async () => {
    const { d, calls } = turnstile();
    expect(await d.verify('', IP)).toEqual({ ok: false, reason: 'missing-token' });
    expect(await d.verify('t'.repeat(2049), IP)).toEqual({ ok: false, reason: 'invalid-token' });
    expect(calls).toHaveLength(0);
  });

  it('checks the hostname and the action of a passing token', async () => {
    expect(await turnstile('otherHost').d.verify('tok', IP)).toMatchObject({ ok: false, reason: 'hostname-mismatch', hostname: 'evil.example.net' });
    expect(await turnstile('otherAction').d.verify('tok', IP)).toMatchObject({ ok: false, reason: 'action-mismatch' });
    expect((await turnstile('otherHost', { hostnames: [] }).d.verify('tok', IP)).ok).toBe(true);
    expect((await turnstile('otherAction', { action: undefined }).d.verify('tok', IP)).ok).toBe(true);
  });

  it('maps the error codes and keeps them', async () => {
    expect(await turnstile('badSecret').d.verify('tok', IP)).toEqual({ ok: false, reason: 'config', codes: ['invalid-input-secret'] });
    expect(await turnstile('internalError').d.verify('tok', IP)).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(await turnstile('badRequest').d.verify('tok', IP)).toMatchObject({ ok: false, reason: 'config', codes: ['bad-request'] });
  });

  it('gives unavailable for no answer, a 5xx and a body that is not JSON, and never throws', async () => {
    for (const answer of ['offline', 'serverError', 'notJson']) {
      const r = await turnstile(answer).d.verify('tok', IP);
      expect(r.ok).toBe(false);
      expect(r.reason).toBe('unavailable');
      expect(JSON.stringify(r)).not.toContain('1x0000000000000000000000000000000AA');
    }
  });

  it('refuses a redirect and sends the secret to no other host', async () => {
    const fx = loadFixture('turnstile');
    const trap = await redirectTrap();
    const d = new TurnstileVerifier({ ...fx.config, endpoint: `${trap.origin}/siteverify` });
    expect(await d.verify('tok', IP)).toEqual({ ok: false, reason: 'unavailable', codes: ['http 302: redirect not followed'] });
    expect(trap.reached).toEqual([]);
  });

  it('fails config validation without a secret', () => {
    expect(() => new TurnstileVerifier({})).toThrow(/secret/);
  });
});

describe('hcaptcha', () => {
  it('posts secret, response, remoteip and sitekey', async () => {
    const { d, calls, fx } = hcaptcha();
    expect((await d.verify(captchaTokens.pass, IP)).ok).toBe(true);
    expect(calls[0]?.form).toEqual({ secret: fx.config.secret, response: captchaTokens.pass, remoteip: IP, sitekey: fx.config.sitekey });
  });

  it('maps the hCaptcha error codes', async () => {
    expect(await hcaptcha('expired').d.verify('tok', IP)).toMatchObject({ reason: 'expired-or-duplicate' });
    expect(await hcaptcha('mismatch').d.verify('tok', IP)).toMatchObject({ reason: 'config', codes: ['sitekey-secret-mismatch'] });
    expect(await hcaptcha('otherHost').d.verify('tok', IP)).toMatchObject({ reason: 'hostname-mismatch' });
    expect(await hcaptcha('serverError').d.verify('tok', IP)).toMatchObject({ reason: 'unavailable', codes: ['http 502'] });
  });
});

describe('fake', () => {
  it('passes a token once, refuses others, and records each call', async () => {
    const d = new FakeCaptchaVerifier({ passTokens: ['ok'] });
    expect(await d.verify('ok', IP)).toEqual({ ok: true, hostname: 'localhost' });
    expect(await d.verify('ok', IP)).toMatchObject({ ok: false, reason: 'expired-or-duplicate' });
    expect(await d.verify('nope')).toMatchObject({ ok: false, reason: 'invalid-token' });
    expect(d.calls).toEqual([
      { token: 'ok', ip: IP },
      { token: 'ok', ip: IP },
      { token: 'nope', ip: undefined },
    ]);
    d.down = true;
    expect(await d.verify('ok')).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('passes nothing by default, so a forgotten fake fails closed', async () => {
    expect(await new FakeCaptchaVerifier().verify('pass')).toMatchObject({ ok: false, reason: 'invalid-token' });
  });
});

describe('CaptchaManager', () => {
  it('verifies with the default driver and builds each named driver', async () => {
    const fx = loadFixture('turnstile');
    const m = new CaptchaManager(
      { default: 'turnstile', drivers: { turnstile: fx.config, fake: { passTokens: ['x'] } } },
      createContainer(),
      { fetch: recordedFetch(fx).fetch },
    );
    expect((await m.verify(captchaTokens.pass, IP)).ok).toBe(true);
    expect(m.driver('fake')).toBeInstanceOf(FakeCaptchaVerifier);
    expect(() => m.checkDrivers()).not.toThrow();
  });
});
