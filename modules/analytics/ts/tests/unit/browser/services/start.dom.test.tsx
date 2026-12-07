// The start of the tag network in jsdom, with timers that a fake clock drives. jsdom has no
// `requestIdleCallback`, so `idle` takes its fallback unless a test passes an idle function.
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type AnalyticsTimers,
  createConsentStore,
  GTAG_SRC,
  IDLE_FALLBACK_MS,
  IDLE_TIMEOUT_MS,
  initAnalytics,
  releaseAnalytics,
  resetAnalytics,
  START_CEILING_MS,
} from '../../../../src/browser/index.mts';
import { clockTimers } from '../../../support/clock-timers.mts';

type Host = { dataLayer?: unknown[]; gtag?: unknown };
const host = globalThis as unknown as Host;

const tagLoaded = (): boolean => [...document.head.querySelectorAll('script')].some((s) => s.src === `${GTAG_SRC}?id=G-TEST1`);
const granted = () => createConsentStore({ storage: null, defaults: { analytics: 'granted' } });

let clock: FakeClock;
beforeEach(() => {
  clock = fakeClock();
});
afterEach(() => {
  resetAnalytics();
  delete host.dataLayer;
  delete host.gtag;
  document.head.replaceChildren();
});

describe('start idle', () => {
  it('queues the config at once and loads the tag after the idle fallback', async () => {
    initAnalytics({ measurementId: 'G-TEST1', consent: granted(), start: 'idle', timers: clockTimers(clock) });
    expect((host.dataLayer ?? []).map((a) => Array.from(a as ArrayLike<unknown>)[0])).toContain('config');
    await clock.advance(IDLE_FALLBACK_MS - 1);
    expect(tagLoaded()).toBe(false);
    await clock.advance(1);
    expect(tagLoaded()).toBe(true);
  });

  it('asks the idle function with the idle timeout when the page has one', () => {
    const asked: number[] = [];
    const timers: AnalyticsTimers = { ...clockTimers(clock), idle: (fn, timeoutMs) => (asked.push(timeoutMs), fn()) };
    initAnalytics({ measurementId: 'G-TEST1', consent: granted(), start: 'idle', timers });
    expect(asked).toEqual([IDLE_TIMEOUT_MS]);
    expect(tagLoaded()).toBe(true);
  });

  it('waits for the grant before it waits for idle', async () => {
    const consent = createConsentStore({ storage: null });
    initAnalytics({ measurementId: 'G-TEST1', consent, start: 'idle', timers: clockTimers(clock) });
    await clock.advance(IDLE_FALLBACK_MS);
    expect(tagLoaded()).toBe(false);
    consent.set({ analytics: 'granted' });
    await clock.advance(IDLE_FALLBACK_MS);
    expect(tagLoaded()).toBe(true);
  });
});

describe('start signal', () => {
  it('loads the tag at releaseAnalytics', async () => {
    initAnalytics({ measurementId: 'G-TEST1', consent: granted(), start: 'signal', timers: clockTimers(clock) });
    await clock.advance(1_000);
    expect(tagLoaded()).toBe(false);
    releaseAnalytics();
    expect(tagLoaded()).toBe(true);
  });

  it('loads the tag at the start ceiling without a signal', async () => {
    initAnalytics({ measurementId: 'G-TEST1', consent: granted(), start: 'signal', timers: clockTimers(clock) });
    await clock.advance(START_CEILING_MS - 1);
    expect(tagLoaded()).toBe(false);
    await clock.advance(1);
    expect(tagLoaded()).toBe(true);
  });

  it('counts a signal of before initAnalytics and still waits for the grant', () => {
    releaseAnalytics();
    const consent = createConsentStore({ storage: null });
    initAnalytics({ measurementId: 'G-TEST1', consent, start: 'signal', timers: clockTimers(clock) });
    expect(tagLoaded()).toBe(false);
    consent.set({ analytics: 'granted' });
    expect(tagLoaded()).toBe(true);
  });
});
