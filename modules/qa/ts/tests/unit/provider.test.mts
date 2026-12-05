import { CLOCK, CONFIG, createApp, LaunchwrightError } from '@launchwrighthq/kernel';
import { QA_TARGETS, qaProvider as libraryQaProvider } from '@launchwrighthq/qa-engine';
import { ShiftClock } from '@launchwrighthq/qa-engine/world';
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { CHECK_TIMEOUT_MS, type QaConfig } from '../../src/config.mts';
import { qaProvider } from '../../src/provider.mts';
import { qaRoutes } from '../../src/routes.mts';

function app(qa: Record<string, unknown>, env: string) {
  return createApp({ providers: [qaProvider], config: { qa }, env });
}

describe('qaProvider', () => {
  it('fails boot with qa.routes.production when qa.routes is on in production', async () => {
    await expect(app({ routes: true }, 'production').boot()).rejects.toMatchObject({ code: 'qa.routes.production' });
  });

  it('boots in production with qa.routes off and mounts no qa route', async () => {
    const a = app({}, 'production');
    await a.boot();
    expect(qaRoutes(a).routes).toEqual([]);
    expect(a.get(CLOCK)).not.toBeInstanceOf(ShiftClock);
    await a.shutdown();
  });

  it('mounts qa.session, qa.persona and qa.clock and wraps the bound clock with qa.routes on', async () => {
    const a = app({ routes: true }, 'local');
    const base = fakeClock('2026-03-01T00:00:00Z');
    a.instance(CLOCK, base);
    await a.boot();
    expect(qaRoutes(a).routes.map((r) => [r.method, r.path, r.id])).toEqual([
      ['POST', '/__qa/session', 'qa.session'],
      ['GET', '/__qa/persona/:id', 'qa.persona'],
      ['POST', '/__qa/clock', 'qa.clock'],
    ]);
    const clock = a.get(CLOCK);
    expect(clock).toBeInstanceOf(ShiftClock);
    expect(clock.now()).toBe(base.now());
    await a.shutdown();
  });

  it('parses config qa.sessionCheckTimeoutMs next to the keys of the library', async () => {
    const a = app({ sessionCheckTimeoutMs: 250, sessionRoute: '/me' }, 'local');
    await a.boot();
    const cfg = a.get(CONFIG).section<QaConfig>('qa');
    expect({ timeout: cfg.sessionCheckTimeoutMs, route: cfg.sessionRoute }).toEqual({ timeout: 250, route: '/me' });
    expect(cfg.sessionCheckTimeoutMs).not.toBe(CHECK_TIMEOUT_MS);
    await a.shutdown();
  });

  it('binds the QA_TARGETS token of the library in a framework container', async () => {
    const a = app({}, 'local');
    await a.boot();
    expect(a.get(QA_TARGETS).names()).toEqual(['fake', 'playwright']);
    await a.shutdown();
  });

  it('replaces the library provider, which reads kernel tokens that a framework app does not bind', async () => {
    const a = createApp({ providers: [libraryQaProvider], config: { qa: {} }, env: 'local' });
    const failure = await a.boot().then(
      () => null,
      (err: unknown) => err,
    );
    expect(failure).toBeInstanceOf(LaunchwrightError);
    expect(failure).toMatchObject({ code: 'kernel.boot', cause: { code: 'kernel.unbound', context: { token: 'kernel.config' } } });
  });
});
