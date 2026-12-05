import { describe, expect, it } from 'vitest';
import { escapeHtml } from '../../../src/index.mts';

describe('escapeHtml', () => {
  it('escapes the five HTML characters as entities', () => {
    expect(escapeHtml(`<a href="x" title='y'>Tom & Jerry</a>`)).toBe('&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;Tom &amp; Jerry&lt;/a&gt;');
  });

  it('escapes an ampersand of an entity once', () => {
    expect(escapeHtml('&amp;')).toBe('&amp;amp;');
  });

  it('leaves text without HTML characters as it is', () => {
    expect(escapeHtml('plain text 42')).toBe('plain text 42');
  });
});
