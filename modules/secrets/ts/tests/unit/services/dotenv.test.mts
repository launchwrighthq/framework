import { describe, expect, it } from 'vitest';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parseDotenv } from '../../../src/index.mts';

describe('parseDotenv', () => {
  it('reads plain, exported, quoted and commented lines', () => {
    const text = [
      '# a comment',
      '',
      'PLAIN=value',
      'export EXPORTED=yes',
      "SINGLE='keeps \\n and $HOME as text'",
      'DOUBLE="line1\\nline2\\t\\"q\\""',
      'INLINE=value # a comment',
      'HASH_IN_VALUE=a#b',
      'EMPTY=',
      '  INDENTED = spaced  ',
      'MULTI="first',
      'second"',
      'PLAIN=later wins',
    ].join('\n');
    expect(Object.fromEntries(parseDotenv(text))).toEqual({
      PLAIN: 'later wins',
      EXPORTED: 'yes',
      SINGLE: 'keeps \\n and $HOME as text',
      DOUBLE: 'line1\nline2\t"q"',
      INLINE: 'value',
      HASH_IN_VALUE: 'a#b',
      EMPTY: '',
      INDENTED: 'spaced',
      MULTI: 'first\nsecond',
    });
  });

  it('accepts CRLF line ends and a byte order mark', () => {
    expect(Object.fromEntries(parseDotenv('﻿A=1\r\nB="2"\r\n'))).toEqual({ A: '1', B: '2' });
  });

  it('names the file and the line of a bad line, never the value', () => {
    const secret = 'do-not-print-this-value';
    for (const text of [`GOOD=1\nnot a pair ${secret}`, `A="${secret}`, `A='${secret}' trailing`]) {
      let error: unknown;
      try {
        parseDotenv(text, 'app.env');
      } catch (err) {
        error = err;
      }
      expect(error).toBeInstanceOf(LaunchwrightError);
      expect((error as LaunchwrightError).code).toBe('secrets.dotenv.parse');
      expect((error as Error).message).toMatch(/^app\.env:\d+: /);
      expect((error as Error).message).not.toContain(secret);
    }
  });
});
