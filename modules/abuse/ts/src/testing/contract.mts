import assert from 'node:assert/strict';
import { moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { CAPTCHA_REASONS, CAPTCHA_SPEC_VERSION, type CaptchaVerifier, MAX_TOKEN_LENGTH } from '../drivers/captcha/contract.mts';

const CAPABILITIES = new Set(['remote-ip', 'hostname', 'action']);

/**
 * The tokens of the contract cases. `make()` of `runContract` gives a driver whose provider
 * passes `pass`, refuses `fail` as unknown, and refuses `spent` as used before (a recorded
 * fixture for a real driver).
 */
export const captchaTokens = {
  pass: 'lw-contract-pass.0000000000000000',
  fail: 'lw-contract-fail.0000000000000000',
  spent: 'lw-contract-spent.000000000000000',
} as const;

/** The client address of the contract cases. */
export const CONTRACT_IP = '203.0.113.7';

/**
 * The contract suite of the `captcha` driver kind.
 * Every driver runs it: `runContract(captchaContract, () => new MyVerifier(...))`.
 */
export const captchaContract = defineContract<CaptchaVerifier>('captcha', CAPTCHA_SPEC_VERSION, [
  {
    name: 'names only known capabilities',
    run(d) {
      for (const cap of d.capabilities) assert.ok(CAPABILITIES.has(cap), `unknown capability ${cap}`);
    },
  },
  {
    name: 'verify passes a good token with no reason',
    async run(d) {
      const r = await d.verify(captchaTokens.pass, CONTRACT_IP);
      assert.equal(r.ok, true, r.reason);
      assert.equal(r.reason, undefined);
    },
  },
  {
    name: 'verify refuses an unknown token as invalid-token',
    async run(d) {
      const r = await d.verify(captchaTokens.fail, CONTRACT_IP);
      assert.equal(r.ok, false);
      assert.equal(r.reason, 'invalid-token');
    },
  },
  {
    name: 'verify refuses a used token as expired-or-duplicate',
    async run(d) {
      const r = await d.verify(captchaTokens.spent, CONTRACT_IP);
      assert.equal(r.ok, false);
      assert.equal(r.reason, 'expired-or-duplicate');
    },
  },
  {
    name: 'verify refuses an empty token as missing-token',
    async run(d) {
      for (const token of ['', '   ']) {
        const r = await d.verify(token, CONTRACT_IP);
        assert.deepEqual([r.ok, r.reason], [false, 'missing-token']);
      }
    },
  },
  {
    name: 'verify refuses a token over the length limit as invalid-token',
    async run(d) {
      const r = await d.verify('x'.repeat(MAX_TOKEN_LENGTH + 1), CONTRACT_IP);
      assert.deepEqual([r.ok, r.reason], [false, 'invalid-token']);
    },
  },
  {
    name: 'verify works without an ip and gives only known reasons',
    async run(d) {
      const ok = await d.verify(captchaTokens.pass);
      assert.equal(ok.ok, true, ok.reason);
      const bad = await d.verify(captchaTokens.fail);
      assert.ok(bad.reason !== undefined && CAPTCHA_REASONS.includes(bad.reason), String(bad.reason));
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/captcha.cases.json') });
