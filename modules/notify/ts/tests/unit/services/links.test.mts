// The links that a message button may carry: http and https URLs and same-origin paths only.
import { describe, expect, it } from 'vitest';
import { isSafeLink } from '../../../src/services/links.mts';

describe('isSafeLink', () => {
  it.each(['javascript:alert(1)', 'data:text/html,hi', '//evil.example', '/\\evil.example', 'tg://resolve?domain=x', 'not a url'])('refuses the link %s as a button link', (url) => {
    expect(isSafeLink(url)).toBe(false);
  });

  it.each(['https://example.com/a', 'http://example.com/a?b=1', '/a', '/a?b=1#c'])('accepts the link %s as a button link', (url) => {
    expect(isSafeLink(url)).toBe(true);
  });
});
