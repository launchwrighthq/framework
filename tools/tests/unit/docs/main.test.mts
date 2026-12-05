import { describe, expect, it } from 'vitest';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { errorText, parseDocsArgs } from '../../../docs/main.mts';

describe('parseDocsArgs', () => {
  it('reads gen with the check flag', () => {
    expect(parseDocsArgs(['gen', '--check'])).toEqual({ command: 'gen', check: true, strict: false, json: false, pages: [] });
  });
  it('reads mark with page paths', () => {
    expect(parseDocsArgs(['mark', 'docs/site/digging-deeper/queues.md']).pages).toEqual(['docs/site/digging-deeper/queues.md']);
  });
  it('reads stale with the json flag', () => {
    expect(parseDocsArgs(['stale', '--json']).json).toBe(true);
  });
  it('refuses an unknown command', () => {
    expect(() => parseDocsArgs(['serve'])).toThrow(/docs\.args/);
  });
  it('refuses an unknown flag', () => {
    expect(() => parseDocsArgs(['gen', '--force'])).toThrow(/docs\.args/);
  });
});

describe('errorText', () => {
  it('prints the message of the cause after the message', () => {
    const error = new LaunchwrightError('docs.git', 'docs.git: git ls-files failed', { cause: new Error('not a git repository') });
    expect(errorText(error)).toBe('docs.git: git ls-files failed\n  cause: not a git repository');
  });
  it('prints the message alone without a cause', () => {
    expect(errorText(new Error('plain'))).toBe('plain');
  });
});
