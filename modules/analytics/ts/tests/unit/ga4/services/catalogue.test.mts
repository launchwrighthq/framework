import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { checkGa4Params, defineGa4Event, GA4_LIMITS, Ga4Registry, ga4Registry, z } from '../../../../src/ga4/index.mts';

function failure(fn: () => unknown): LaunchwrightError {
  try {
    fn();
  } catch (error) {
    if (error instanceof LaunchwrightError) return error;
    throw error;
  }
  throw new Error('expected a LaunchwrightError');
}

function params(count: number): Record<string, z.ZodString> {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => [`p${i}`, z.string()]));
}

describe('defineGa4Event', () => {
  it('gives the name, the schema and the via of the event', () => {
    const schema = z.strictObject({ plan: z.enum(['free', 'pro']) });
    const def = defineGa4Event('plan_chosen', schema, { via: 'client' });
    expect([def.name, def.schema, def.via]).toEqual(['plan_chosen', schema, 'client']);
  });

  it.each([
    ['9lives', 'name'],
    ['has-dash', 'name'],
    ['a'.repeat(GA4_LIMITS.nameLength + 1), 'name'],
    ['google_click', 'name'],
    ['ga_view', 'name'],
    ['firebase_open', 'name'],
    ['session_start', 'name'],
    ['first_visit', 'name'],
    ['user_engagement', 'name'],
  ])('refuses the event name %s with field %s', (name, field) => {
    const err = failure(() => defineGa4Event(name, z.strictObject({})));
    expect([err.code, err.context.field]).toEqual(['analytics.ga4.invalid', field]);
  });

  it('accepts a name of exactly forty characters', () => {
    expect(defineGa4Event('a'.repeat(GA4_LIMITS.nameLength), z.strictObject({})).name).toHaveLength(40);
  });

  it('refuses more than twenty-five params', () => {
    const err = failure(() => defineGa4Event('too_many', z.strictObject(params(GA4_LIMITS.params + 1))));
    expect([err.code, err.context.field]).toEqual(['analytics.ga4.invalid', 'params']);
    expect(defineGa4Event('just_enough', z.strictObject(params(GA4_LIMITS.params))).name).toBe('just_enough');
  });

  it('refuses a param name over forty characters', () => {
    const long = 'p'.repeat(GA4_LIMITS.paramNameLength + 1);
    const err = failure(() => defineGa4Event('long_param', z.strictObject({ [long]: z.string() })));
    expect([err.code, err.context.field]).toEqual(['analytics.ga4.invalid', `params.${long}`]);
  });

  it('refuses a param name with a reserved prefix', () => {
    const err = failure(() => defineGa4Event('prefixed_param', z.strictObject({ ga_source: z.string() })));
    expect(err.context.field).toBe('params.ga_source');
  });

  it('refuses a schema that is not an object schema', () => {
    const err = failure(() => defineGa4Event('not_object', z.string() as unknown as z.ZodObject));
    expect([err.code, err.context.field]).toEqual(['analytics.ga4.invalid', 'params']);
  });

  it('registers the definition and replaces it on with', () => {
    const def = defineGa4Event('trial_started', z.strictObject({}));
    expect(ga4Registry.get('trial_started')).toBe(def);
    const server = def.with({ via: 'server' });
    expect([server.via, server.schema, ga4Registry.get('trial_started')]).toEqual(['server', def.schema, server]);
  });
});

describe('checkGa4Params', () => {
  const plan = defineGa4Event('plan_viewed', z.strictObject({ plan: z.string(), seats: z.number().int().optional() }));

  it('returns the params that the schema parsed', () => {
    expect(checkGa4Params(plan, { plan: 'pro', seats: 3 })).toEqual({ plan: 'pro', seats: 3 });
    expect(checkGa4Params('plan_viewed', { plan: 'free' })).toEqual({ plan: 'free' });
  });

  it('refuses params that break the schema with the field', () => {
    const err = failure(() => checkGa4Params(plan, { plan: 'pro', seats: 1.5 }));
    expect([err.code, err.context.field]).toEqual(['analytics.ga4.invalid', 'params.seats']);
  });

  it('refuses a string value over one hundred characters', () => {
    const err = failure(() => checkGa4Params(plan, { plan: 'x'.repeat(GA4_LIMITS.valueLength + 1) }));
    expect([err.code, err.context.field]).toEqual(['analytics.ga4.invalid', 'params.plan']);
    expect(checkGa4Params(plan, { plan: 'x'.repeat(GA4_LIMITS.valueLength) }).plan).toHaveLength(100);
  });

  it('refuses a long string value inside an item', () => {
    const err = failure(() => checkGa4Params('custom_cart', { items: [{ item_name: 'y'.repeat(101) }] }));
    expect(err.context.field).toBe('params.items.0.item_name');
  });

  it('keeps the longer GA4 limit of page_location', () => {
    const location = `https://example.test/${'a'.repeat(900)}`;
    expect(checkGa4Params('page_view', { page_location: location }).page_location).toBe(location);
  });

  it('passes an unknown name through the name and param rules', () => {
    expect(checkGa4Params('free_form', { a: 1 })).toEqual({ a: 1 });
    expect(failure(() => checkGa4Params('session_start', {})).context.field).toBe('name');
    expect(failure(() => checkGa4Params('free_form', params(26) as unknown as Record<string, unknown>)).context.field).toBe('params');
  });

  it('refuses an unknown name in strict mode', () => {
    const err = failure(() => checkGa4Params('never_defined', {}, { strict: true, registry: new Ga4Registry() }));
    expect([err.code, err.context.name]).toEqual(['analytics.ga4.unknown', 'never_defined']);
  });

  it('accepts a registered name in strict mode', () => {
    expect(checkGa4Params('plan_viewed', { plan: 'pro' }, { strict: true })).toEqual({ plan: 'pro' });
  });
});
