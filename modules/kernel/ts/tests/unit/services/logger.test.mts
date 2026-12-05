import { afterEach, describe, expect, it } from 'vitest';
import { jsonLogger } from '../../../src/index.mts';
import { setRedactLists } from '../../../src/services/key-words.mts';
import { fakeClock } from '../../../src/testing/index.mts';

afterEach(() => {
  setRedactLists({});
});

function capture(opts: Parameters<typeof jsonLogger>[0] = {}) {
  const lines: Array<Record<string, unknown>> = [];
  const log = jsonLogger({ ...opts, write: (line) => void lines.push(JSON.parse(line)) });
  return { log, lines };
}

describe('jsonLogger', () => {
  it('writes one JSON line with level, message and fields', () => {
    const { log, lines } = capture();
    log.info('started', { jobs: 3000 });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 'info', msg: 'started', jobs: 3000 });
    expect(typeof lines[0]?.time).toBe('string');
  });

  it('stamps each line with the time of the injected clock', async () => {
    const clock = fakeClock('2026-03-04T05:06:07Z');
    const { log, lines } = capture({ clock });
    log.info('first');
    await clock.advance(1500);
    log.info('second');
    expect(lines.map((l) => l.time)).toEqual(['2026-03-04T05:06:07.000Z', '2026-03-04T05:06:08.500Z']);
  });

  it('drops lines below the level', () => {
    const { log, lines } = capture({ level: 'warn' });
    log.debug('a');
    log.info('b');
    log.warn('c');
    log.error('d');
    expect(lines.map((l) => l.msg)).toEqual(['c', 'd']);
  });

  it('redacts password, token and secret keys at any depth', () => {
    const { log, lines } = capture();
    log.info('login', {
      user: 'ann',
      password: 'p1',
      apiToken: 't1',
      client_secret: 's1',
      nested: { token: 't2', list: [{ password_hash: 'h1' }] },
    });
    const line = lines[0] as Record<string, any>;
    expect(line.user).toBe('ann');
    expect(line.password).toBe('[redacted]');
    expect(line.apiToken).toBe('[redacted]');
    expect(line.client_secret).toBe('[redacted]');
    expect(line.nested.token).toBe('[redacted]');
    expect(line.nested.list[0].password_hash).toBe('[redacted]');
    expect(JSON.stringify(line)).not.toMatch(/p1|t1|s1|t2|h1/);
  });

  it('redacts each key with a secret word of the secrets rule, plural included', () => {
    const { log, lines } = capture();
    log.info('call', { api_key: 'k1', Authorization: 'b1', inputTokens: 12, monkey: 'm', tokenizer: 't' });
    expect(lines[0]).toMatchObject({ api_key: '[redacted]', Authorization: '[redacted]', inputTokens: '[redacted]', monkey: 'm', tokenizer: 't' });
  });

  it('keeps a key name such as an effect or cache key visible', () => {
    const { log, lines } = capture();
    log.info('stored', { key: 'r-3', cacheKey: 'c-1', keys: ['a'] });
    expect(lines[0]).toMatchObject({ key: 'r-3', cacheKey: 'c-1', keys: ['a'] });
  });

  it('redacts the project words and keeps the project allow keys visible', () => {
    const { log, lines } = capture();
    setRedactLists({ words: ['otp'], allow: ['session_token'] });
    log.info('login', { otp: '123456', session_token: 's-1', password: 'p' });
    expect(lines[0]).toMatchObject({ otp: '[redacted]', session_token: 's-1', password: '[redacted]' });
  });

  it('keeps a key of the allow option visible', () => {
    const { log, lines } = capture({ allow: ['token_count'] });
    log.info('call', { token_count: 12, token: 't' });
    expect(lines[0]).toMatchObject({ token_count: 12, token: '[redacted]' });
  });

  it('redacts extra keys and the bindings of a child', () => {
    const { log, lines } = capture({ redact: ['apiKey'] });
    const child = log.child({ module: 'mail', secret: 'x' });
    child.warn('sent', { apiKey: 'k', id: 1 });
    expect(lines[0]).toMatchObject({ module: 'mail', secret: '[redacted]', apiKey: '[redacted]', id: 1 });
  });

  it('writes an Error field as name and message', () => {
    const { log, lines } = capture();
    log.error('failed', { err: new Error('boom') });
    expect(lines[0]?.err).toMatchObject({ name: 'Error', message: 'boom' });
  });

  it('puts the bindings on every line and lets a line field win', () => {
    const { log, lines } = capture({ bindings: { release: '1842-a1b2c3d' } });
    log.info('a');
    log.child({ job: 1 }).warn('b', { release: 'own' });
    expect(lines).toEqual([
      expect.objectContaining({ msg: 'a', release: '1842-a1b2c3d' }),
      expect.objectContaining({ msg: 'b', job: 1, release: 'own' }),
    ]);
  });
});
