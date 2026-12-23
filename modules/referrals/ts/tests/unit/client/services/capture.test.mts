import { describe, expect, it } from 'vitest';
import { arrivalOf, captureReferral } from '../../../../src/client/index.mts';
import type { ArrivalInput, CapturedLink } from '../../../../src/client/index.mts';

const TARGET = { kind: 'episode', key: 'ep-7', position: 90 };

/** A client whose capture records each arrival and answers `captured` with a target. */
function recorder(): { client: { capture(a: ArrivalInput): Promise<CapturedLink> }; sent: ArrivalInput[] } {
  const sent: ArrivalInput[] = [];
  return { sent, client: { capture: async (a) => (sent.push(a), { outcome: 'captured' as const, target: TARGET }) } };
}

describe('arrivalOf', () => {
  it('reads a web arrival from the ref query key', () => {
    expect(arrivalOf({ location: { pathname: '/watch', search: '?ref=r_abcDEF1234&c=x1' } })).toEqual({ kind: 'web', url: '/watch?ref=r_abcDEF1234&c=x1' });
  });

  it('reads a Telegram arrival from the start parameter of the init data', () => {
    expect(arrivalOf({ location: { pathname: '/', search: '' }, telegram: { initDataUnsafe: { start_param: 'c12__r_abcDEF1234' } } })).toEqual({ kind: 'telegram', startParam: 'c12__r_abcDEF1234' });
  });

  it('reads a Telegram arrival from the tgWebAppStartParam query key', () => {
    expect(arrivalOf({ location: { pathname: '/', search: '?tgWebAppStartParam=r_abcDEF1234' }, telegram: {} })).toEqual({ kind: 'telegram', startParam: 'r_abcDEF1234' });
  });

  it('gives null for a page without a referral', () => {
    expect(arrivalOf({ location: { pathname: '/', search: '?utm_source=x' }, telegram: {} })).toBeNull();
  });
});

describe('captureReferral', () => {
  it('posts the arrival of the page and gives the outcome and the target', async () => {
    const r = recorder();
    const got = await captureReferral(r.client, { location: { pathname: '/', search: '?ref=r_abcDEF1234' } });
    expect([got, r.sent]).toEqual([{ outcome: 'captured', target: TARGET }, [{ kind: 'web', url: '/?ref=r_abcDEF1234' }]]);
  });

  it('posts nothing for a page without a referral', async () => {
    const r = recorder();
    const got = await captureReferral(r.client, { location: { pathname: '/', search: '' }, telegram: {} });
    expect([got, r.sent]).toEqual([{ outcome: 'none', target: null }, []]);
  });

  it('gives no target when the server names none', async () => {
    const got = await captureReferral({ capture: async () => ({ outcome: 'taken' as const }) }, { location: { pathname: '/', search: '?ref=r_abcDEF1234' } });
    expect(got).toEqual({ outcome: 'taken', target: null });
  });
});
