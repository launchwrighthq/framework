import { describe, expect, it } from 'vitest';
import { envConfig } from '../../src/config.mts';

const push = ['node', 'scripts/env-store.mjs', 'push', '{env}'];

describe('envConfig', () => {
  it('leaves store and stores out when the project sets neither', () => {
    expect(Object.keys(envConfig.parse({}))).toEqual(['files', 'engineTimeoutMs', 'selector']);
  });

  it('keeps every key of a store, whatever its kind', () => {
    const store = { kind: 'command', push, whole: false, file: '.env.{env}', marker: 'host', apps: ['api'] };
    expect(envConfig.parse({ store }).store).toEqual(store);
  });

  it('keeps each named store of stores in order', () => {
    const stores = [
      { name: 'cloud', kind: 'aws-secrets-manager', region: 'eu-west-1' },
      { name: 'host', kind: 'command', push, whole: true },
    ];
    expect(envConfig.parse({ stores }).stores).toEqual(stores);
  });

  it('refuses a store without a kind and a named store without a name', () => {
    expect(envConfig.safeParse({ store: { region: 'eu-west-1' } }).success).toBe(false);
    expect(envConfig.safeParse({ stores: [{ kind: 'command', push }] }).success).toBe(false);
  });

  it('refuses a store value that is not a string, a boolean or a list of strings', () => {
    expect(envConfig.safeParse({ store: { kind: 'command', retries: 3 } }).success).toBe(false);
    expect(envConfig.safeParse({ store: { kind: 'command', push: { argv: push } } }).success).toBe(false);
  });
});
