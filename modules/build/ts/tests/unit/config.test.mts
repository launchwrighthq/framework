import { describe, expect, it } from 'vitest';
import { buildConfig, DEFAULT_API_PATTERN, DEFAULT_BUDGET, DEFAULT_PAYLOAD_KB } from '../../src/index.mts';

const DEFAULTS = { payloadKb: DEFAULT_PAYLOAD_KB, scriptKbBrotli: 375, maxPreloads: 5, maxStylesheets: 2 };

describe('buildConfig', () => {
  it('gives the default payload cap and the default page budget to an empty section', () => {
    expect(buildConfig.parse(undefined)).toEqual({ budget: DEFAULTS, examples: {} });
    expect(buildConfig.parse({})).toEqual({ budget: DEFAULTS, examples: {} });
    expect(buildConfig.parse({ budget: {} })).toEqual({ budget: { payloadKb: DEFAULT_PAYLOAD_KB, ...DEFAULT_BUDGET }, examples: {} });
  });

  it('keeps a payload cap that the project sets', () => {
    expect(buildConfig.parse({ budget: { payloadKb: 16 } })).toEqual({ budget: { ...DEFAULTS, payloadKb: 16 }, examples: {} });
  });

  it('keeps each page budget key that the project sets', () => {
    expect(buildConfig.parse({ budget: { scriptKbBrotli: 500, maxPreloads: 8, maxStylesheets: 0 } })).toEqual({
      budget: { payloadKb: DEFAULT_PAYLOAD_KB, scriptKbBrotli: 500, maxPreloads: 8, maxStylesheets: 0 },
      examples: {},
    });
  });

  it('refuses a script cap of zero, a negative count and a count that is not whole', () => {
    expect(buildConfig.safeParse({ budget: { scriptKbBrotli: 0 } }).success).toBe(false);
    expect(buildConfig.safeParse({ budget: { maxPreloads: -1 } }).success).toBe(false);
    expect(buildConfig.safeParse({ budget: { maxStylesheets: 1.5 } }).success).toBe(false);
  });

  it('refuses a payload cap of zero or below', () => {
    expect(buildConfig.safeParse({ budget: { payloadKb: 0 } }).success).toBe(false);
    expect(buildConfig.safeParse({ budget: { payloadKb: -1 } }).success).toBe(false);
  });

  it('refuses an unknown key in the section and in the budget', () => {
    expect(buildConfig.safeParse({ budgets: {} }).success).toBe(false);
    expect(buildConfig.safeParse({ budget: { payloadKb: 16, scriptKb: 1 } }).success).toBe(false);
  });
});

/** The smallest valid example entry. */
const ADMIN = { title: 'Admin example', kind: 'console', app: 'apps/console', kit: 'react', frame: 'desktop', server: { command: 'node serve.mts', readyPath: '/v1/console/me' } };

describe('buildConfig examples', () => {
  it('fills the base, the routes and the API pattern of an entry', () => {
    expect(buildConfig.parse({ examples: { admin: ADMIN } }).examples).toEqual({ admin: { ...ADMIN, base: '/', routes: [], apiPattern: DEFAULT_API_PATTERN } });
  });

  it('keeps every optional field that an entry sets', () => {
    const client = {
      ...ADMIN,
      kind: 'client',
      kit: 'solid',
      frame: 'phone',
      platforms: ['web', 'telegram', 'pwa'],
      base: '/framework/examples/client/app/',
      signIn: '/__e2e/member',
      routes: ['/discover?tab=new'],
      apiPattern: '^/api/',
      fixtures: 'demo/client',
    };
    expect(buildConfig.parse({ examples: { client } }).examples.client).toEqual(client);
  });

  it.each([
    ['an unknown kind', { ...ADMIN, kind: 'mobile' }],
    ['a base without the last slash', { ...ADMIN, base: '/framework/admin' }],
    ['a route without the first slash', { ...ADMIN, routes: ['users'] }],
    ['an API pattern that is not a regex', { ...ADMIN, apiPattern: '(' }],
    ['a server without a ready path', { ...ADMIN, server: { command: 'node serve.mts' } }],
    ['an unknown key', { ...ADMIN, theme: 'dark' }],
  ])('refuses an entry with %s', (_case, entry) => {
    expect(buildConfig.safeParse({ examples: { admin: entry } }).success).toBe(false);
  });

  it('refuses an example name with a capital letter', () => {
    expect(buildConfig.safeParse({ examples: { Admin: ADMIN } }).success).toBe(false);
  });
});
