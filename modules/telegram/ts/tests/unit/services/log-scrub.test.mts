// The secret scrubber in the logger path: a Logger wrapper that strips a
// bot token, a Postgres URL and a bearer token from every line.
import { jsonLogger } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { scrubLogger } from '../../../src/services/log-scrub.mts';
import { BOT_A } from '../../support/harness.mts';

const TOKEN = BOT_A.token;

/** A `jsonLogger` whose lines go to an array, so a test can read what it wrote. */
function capture(): { lines: string[]; logger: ReturnType<typeof jsonLogger> } {
  const lines: string[] = [];
  return { lines, logger: jsonLogger({ level: 'debug', write: (line) => lines.push(line) }) };
}

describe('scrubLogger', () => {
  it('strips a bot token from the log message', () => {
    const { lines, logger } = capture();
    scrubLogger(logger).info(`call failed for ${TOKEN}`);
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain(TOKEN);
    expect(lines[0]).toContain('[redacted]');
  });

  it('strips a bot token from a field value', () => {
    const { lines, logger } = capture();
    scrubLogger(logger).error('send failed', { detail: `url holds ${TOKEN}` });
    expect(lines[0]).not.toContain(TOKEN);
  });

  it('redacts a postgres url and a bearer token', () => {
    const { lines, logger } = capture();
    scrubLogger(logger).warn('dsn postgres://user:secretpw@db:5432/app with Bearer abc.def-123');
    expect(lines[0]).not.toContain('secretpw');
    expect(lines[0]).not.toContain('abc.def-123');
  });

  it('strips the exact token from a child binding', () => {
    const { lines, logger } = capture();
    scrubLogger(logger, { token: 'opaque-secret-value' }).child({ at: 'opaque-secret-value' }).info('hi');
    expect(lines[0]).not.toContain('opaque-secret-value');
  });
});
