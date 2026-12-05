// The provider options: the merge order per profile and the OMIT value.
import { describe, expect, it } from 'vitest';
import type { ProfileOptions } from '../../../src/index.mts';
import * as root from '../../../src/index.mts';
import { type DriverProfile, mergedOptions, OMIT, withoutOmit } from '../../../src/services/types.mts';

const profile: DriverProfile = { name: 'main', timeoutMs: 1, bindsSchema: true, alwaysThinks: false, noTemperature: false, providerOptions: { openai: { a: 1, b: 1, c: 1 } } };

describe('mergedOptions', () => {
  it('merges profile then call then profile options', () => {
    const merged = mergedOptions(profile, { providerOptions: { openai: { b: 2, c: 2 }, gemini: { z: 9 } }, profileOptions: { main: { c: 3 }, other: { a: 4 } } }, 'openai');
    expect(merged).toEqual({ a: 1, b: 2, c: 3 });
  });
});

describe('OMIT', () => {
  it('is the registered symbol that every build of the module shares', () => {
    expect(OMIT).toBe(Symbol.for('launchwright.llm.omit'));
  });

  it('removes every OMIT value at any depth', () => {
    const body = { a: OMIT, b: { c: OMIT, d: [OMIT, { e: OMIT, f: 1 }] }, g: null };
    expect(withoutOmit(body)).toEqual({ b: { d: [{ f: 1 }] }, g: null });
  });
});

describe('the package root', () => {
  it('gives OMIT and the option helpers from the package root', () => {
    expect([root.OMIT, root.mergedOptions, root.withoutOmit]).toEqual([OMIT, mergedOptions, withoutOmit]);
    const options: ProfileOptions = { main: { c: OMIT } };
    expect(withoutOmit(options)).toEqual({ main: {} });
  });
});
