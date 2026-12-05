import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { envProfiles, LaunchwrightError } from '../../../src/index.mts';

interface EnvProfilesCase {
  name: string;
  prefix: string;
  tasks: string[];
  refs?: Record<string, string>;
  env: Record<string, string>;
  expect?: unknown;
  error?: { key: string };
}

const file = new URL('../../../../fixtures/env-profiles.cases.json', import.meta.url);
const cases = JSON.parse(readFileSync(file, 'utf8')) as EnvProfilesCase[];

function caught(run: () => unknown): LaunchwrightError {
  try {
    run();
  } catch (err) {
    if (err instanceof LaunchwrightError) return err;
    throw err;
  }
  throw new Error('envProfiles threw nothing');
}

describe('envProfiles', () => {
  it.each(cases.filter((c) => c.error === undefined))('builds the config of the case "$name"', (c) => {
    expect(envProfiles(c.env, c.prefix, { tasks: c.tasks, ...(c.refs ? { refs: c.refs } : {}) })).toStrictEqual(c.expect);
  });

  it.each(cases.filter((c) => c.error !== undefined))('refuses the env of the case "$name"', (c) => {
    const err = caught(() => envProfiles(c.env, c.prefix, { tasks: c.tasks, ...(c.refs ? { refs: c.refs } : {}) }));
    expect(err.code).toBe('kernel.env.profiles');
    expect(err.context).toStrictEqual({ key: c.error?.key });
    expect(Object.values(c.env).filter((value) => value !== '' && err.message.includes(value))).toStrictEqual([]);
  });

  it('reads an unset value of the env map as empty', () => {
    expect(envProfiles({ PROXY_A_DRIVER: 'webshare', PROXY_A_TOKEN: undefined }, 'PROXY', { tasks: [] })).toStrictEqual({
      profiles: { a: { driver: 'webshare' } },
      tasks: {},
    });
  });
});
