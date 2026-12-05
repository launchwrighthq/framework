import { describe, expect, it } from 'vitest';
import { camel, compareVersions, kebab, pascal, shq, snake, words } from '../../../src/services/text.mts';

const NAME = 'a-b_c/d[e]';

describe('words', () => {
  it('splits at separators and camel humps', () => {
    expect(words('send-digest_now/page [id]')).toEqual(['send', 'digest', 'now', 'page', 'id']);
    expect(words('getHTTPResponse2Fast')).toEqual(['get', 'HTTP', 'Response2', 'Fast']);
  });
});

describe('camel', () => {
  it('joins the words of one name into camel case', () => {
    expect([camel(NAME), camel('send-digest'), camel('SendDigest'), camel('MAX_GPUS'), camel('users/[id]')]).toEqual([
      'aBCDe',
      'sendDigest',
      'sendDigest',
      'maxGpus',
      'usersId',
    ]);
  });
});

describe('pascal', () => {
  it('joins the words of one name into pascal case', () => {
    expect([pascal(NAME), pascal('send-digest'), pascal('userRoles')]).toEqual(['ABCDe', 'SendDigest', 'UserRoles']);
  });
});

describe('snake', () => {
  it('joins the words of one name with underscores', () => {
    expect([snake(NAME), snake('keyFor'), snake('MAX_GPUS'), snake('HTTPServer')]).toEqual(['a_b_c_de', 'key_for', 'max_gpus', 'http_server']);
  });
});

describe('kebab', () => {
  it('joins the words of one name with hyphens', () => {
    expect([kebab(NAME), kebab('sendDigest'), kebab('send_digest')]).toEqual(['a-b-c-de', 'send-digest', 'send-digest']);
  });
});

describe('compareVersions', () => {
  it('orders versions by the semver core', () => {
    expect(compareVersions('1.2.3', '1.10.0')).toBeLessThan(0);
    expect(compareVersions('2.0.0', '1.99.99')).toBeGreaterThan(0);
    expect(compareVersions('v1.2.3', '1.2.3+build.5')).toBe(0);
  });

  it('puts a pre-release before its release', () => {
    expect(compareVersions('1.5.0-rc.1', '1.5.0')).toBeLessThan(0);
    expect(compareVersions('1.5.0-rc.2', '1.5.0-rc.10')).toBeLessThan(0);
    expect(compareVersions('1.5.0-alpha', '1.5.0-1')).toBeGreaterThan(0);
  });

  it('throws kernel.version.invalid for a value that is not semver', () => {
    expect(() => compareVersions('1.2', '1.2.0')).toThrowError(expect.objectContaining({ code: 'kernel.version.invalid', context: { version: '1.2' } }));
  });
});

describe('shq', () => {
  it('quotes a value for a POSIX shell', () => {
    expect(shq(`it's $HOME`)).toBe(`'it'\\''s $HOME'`);
    expect(shq('')).toBe(`''`);
  });
});
