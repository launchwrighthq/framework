import { z } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CONTENT_TARGETS,
  FACT_KINDS,
  FUNNELS,
  GOAL_CONDITIONS,
  OFFER_KINDS,
  PAYMENT_LABELS,
  USAGE_COUNTERS,
  USER_COLUMNS,
} from '../../../src/services/registries-tokens.mts';
import { type GrowthApp, growthApp } from '../../support/growth.mts';

let t: GrowthApp;
beforeEach(async () => {
  t = await growthApp();
});
afterEach(async () => {
  await t.close();
});

describe('registerGrowth', () => {
  it('binds the framework conditions, fact kinds and the link funnel', () => {
    expect(t.app.get(GOAL_CONDITIONS).list().map((c) => c.name)).toEqual(['content_consumed', 'content_completed', 'pwa_installed', 'email_added', 'telegram_linked', 'paid', 'paid_amount']);
    expect(t.app.get(FACT_KINDS).has('user.paid_first')).toBe(true);
    expect(t.app.get(FUNNELS).list().map((f) => f.name)).toEqual(['link', 'landing', 'listening']);
  });

  it.each([
    ['content_target', () => t.app.get(CONTENT_TARGETS).register({ name: 'podcast', label: 'Again', search: async () => [], describe: async () => null })],
    ['offer', () => t.app.get(OFFER_KINDS).register({ name: 'free_month', label: 'Again', fields: z.object({}), claim: async () => undefined })],
    ['goal_condition', () => t.app.get(GOAL_CONDITIONS).register({ name: 'paid', label: 'Again', params: z.object({}), met: async () => true })],
    ['fact_kind', () => t.app.get(FACT_KINDS).register({ name: 'user.paid', label: 'Again' })],
    ['funnel', () => t.app.get(FUNNELS).register({ name: 'link', label: 'Again', steps: [] })],
    ['user_column', () => t.app.get(USER_COLUMNS).register({ name: 'episodes', label: 'Again', read: async () => new Map() })],
    ['usage_counter', () => {
      t.app.get(USAGE_COUNTERS).register({ name: 'plays', label: 'Plays', read: async () => 0 });
      t.app.get(USAGE_COUNTERS).register({ name: 'plays', label: 'Again', read: async () => 0 });
    }],
  ])('refuses a second %s entry of one name', (what, add) => {
    expect(add).toThrow(expect.objectContaining({ code: `partners.${what}.duplicate` }));
  });

  it('takes a product payment label beside the framework entries', () => {
    t.app.get(PAYMENT_LABELS).register({ name: 'plans', labels: async () => new Map() });
    expect(t.app.get(PAYMENT_LABELS).list().map((l) => l.name)).toEqual(['plans']);
  });
});
