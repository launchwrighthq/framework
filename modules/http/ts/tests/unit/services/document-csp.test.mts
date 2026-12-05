import { createHash } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { documentCsp } from '../../../src/index.mts';

const sha = (script: string): string => `'sha256-${createHash('sha256').update(script, 'utf8').digest('base64')}'`;

const THEME = "document.documentElement.dataset.theme = localStorage.getItem('theme') ?? 'light';";
const BOOT = '\n  window.__boot = { "at": 1 };\n';
const HTML = `<!doctype html><html><head><script>${THEME}</script><script type="module" src="/assets/main-a1.js"></script></head><body><div id="app"></div><SCRIPT data-x="1">${BOOT}</SCRIPT><script></script></body></html>`;

describe('documentCsp', () => {
  it('names the sha256 hash of each inline script, and none for a script with src or with no text', () => {
    expect(documentCsp(HTML)).toBe(
      `default-src 'self'; script-src 'self' ${sha(THEME)} ${sha(BOOT)}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'`,
    );
  });

  it('gives a policy with no hash for a document with no inline script', () => {
    expect(documentCsp('<!doctype html><script type="module" src="/assets/main.js"></script>')).toContain("script-src 'self'; style-src");
  });

  it('adds the origins of extra to img-src, media-src and connect-src', () => {
    const policy = documentCsp('<!doctype html>', { img: ['https://media.example.com', 'http://127.0.0.1:9000/'], media: ['https://media.example.com:443'], connect: ['https://api.example.com'] });
    expect(policy.split('; ').slice(3, 6)).toEqual([
      "img-src 'self' data: blob: https://media.example.com http://127.0.0.1:9000",
      "media-src 'self' blob: https://media.example.com",
      "connect-src 'self' https://api.example.com",
    ]);
  });

  it('refuses a source that is no http or https origin', () => {
    const refused: string[] = [];
    for (const source of ['*', "'unsafe-inline'", 'data:', 'ftp://files.example.com', 'media.example.com', 'https://user:pw@media.example.com', 'https://media.example.com/bucket', 'https://media.example.com/?a=1', 'https://a.example.com; script-src *']) {
      try {
        documentCsp('<!doctype html>', { img: [source] });
      } catch (err) {
        if (err instanceof LaunchwrightError && err.code === 'http.csp.invalid' && err.context?.directive === 'img-src') refused.push(source);
      }
    }
    expect(refused).toHaveLength(9);
  });
});
