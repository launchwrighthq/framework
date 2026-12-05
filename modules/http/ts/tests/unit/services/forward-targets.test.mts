import { describe, expect, it } from 'vitest';
import { FORWARD_TARGETS_ENV, forwardTargets, httpConfig } from '../../../src/index.mts';

const env = (text: string | undefined) => ({ [FORWARD_TARGETS_ENV]: text });

/** The error that `forwardTargets` throws for `text`. */
function refusal(text: string): Error {
  try {
    forwardTargets(env(text));
  } catch (err) {
    return err as Error;
  }
  throw new Error('forwardTargets accepted the text');
}

describe('forwardTargets', () => {
  it('gives the targets map that the config schema accepts', () => {
    const targets = { 'admin.serve': 'http://127.0.0.1:4101', 'api.api': 'http://api-api:8000' };
    expect(forwardTargets(env(JSON.stringify(targets)))).toEqual(targets);
    expect(httpConfig.parse({ forward: { targets: forwardTargets(env(JSON.stringify(targets))) } }).forward.targets).toEqual(targets);
  });

  it('gives an empty map when the variable is unset or blank', () => {
    expect(forwardTargets({})).toEqual({});
    expect(forwardTargets(env(undefined))).toEqual({});
    expect(forwardTargets(env('  '))).toEqual({});
  });

  it('gives an empty map for the marker of the apps contract probe', () => {
    expect(forwardTargets(env('\u0000lw-env-0\u0000'))).toEqual({});
    expect(forwardTargets(env('\u0000lw-env-12\u0000'))).toEqual({});
  });

  it('refuses text that holds the probe marker inside other text', () => {
    expect(refusal('x\u0000lw-env-0\u0000')).toMatchObject({ code: 'http.forward.targets' });
  });

  it('refuses text that is not JSON with the parse error as the cause', () => {
    const err = refusal('{admin.serve');
    expect(err).toMatchObject({ code: 'http.forward.targets' });
    expect(err.cause).toBeInstanceOf(SyntaxError);
  });

  it.each([
    ['an array', '["http://admin:8000"]'],
    ['a string', '"http://admin:8000"'],
    ['null', 'null'],
  ])('refuses JSON that is %s and not an object', (_kind, text) => {
    expect(() => forwardTargets(env(text))).toThrow(expect.objectContaining({ code: 'http.forward.targets' }));
  });

  it.each([
    ['a name without a process', { admin: 'http://admin:8000' }],
    ['a URL with a path', { 'admin.serve': 'http://admin:8000/api' }],
    ['a URL that is not http', { 'admin.serve': 'ftp://admin:21' }],
    ['a value that is not a string', { 'admin.serve': 8000 }],
  ])('refuses an entry with %s', (_kind, targets) => {
    expect(() => forwardTargets(env(JSON.stringify(targets)))).toThrow(expect.objectContaining({ code: 'http.forward.targets' }));
  });

  it('names the entry and no URL in the message', () => {
    const { message } = refusal(JSON.stringify({ 'admin.serve': 'http://secret-host:8000/x' }));
    expect(message).toContain('"admin.serve"');
    expect(message).not.toContain('secret-host');
  });
});
