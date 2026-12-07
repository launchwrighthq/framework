import { createHash } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { type DocumentCspSources, documentCsp } from '../../../src/index.mts';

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

describe('documentCsp script and worker sources', () => {
  const DEFAULT = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'";

  it('gives the default policy for empty script and worker lists', () => {
    expect(documentCsp('<!doctype html>', { script: [], worker: [], img: [], connect: [] })).toBe(DEFAULT);
  });

  it('adds script sources after the inline hashes and a worker-src directive before frame-ancestors', () => {
    const policy = documentCsp(`<!doctype html><script>${THEME}</script>`, { script: ['https://www.googletagmanager.com'], worker: ["'self'", 'blob:'] });
    expect(policy).toBe(
      `default-src 'self'; script-src 'self' ${sha(THEME)} https://www.googletagmanager.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'`,
    );
  });

  it('accepts a host with one leading wildcard label in every directive', () => {
    const wild = 'https://*.google-analytics.com';
    const policy = documentCsp('<!doctype html>', { script: [wild], img: [wild], media: [wild], connect: [wild, 'HTTPS://*.Analytics.Google.com:443/'], worker: [wild] });
    expect(policy.split('; ')).toEqual([
      "default-src 'self'",
      `script-src 'self' ${wild}`,
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: blob: ${wild}`,
      `media-src 'self' blob: ${wild}`,
      `connect-src 'self' ${wild} https://*.analytics.google.com`,
      `worker-src ${wild}`,
      "frame-ancestors 'none'",
    ]);
  });

  it('keeps the port of a wildcard host', () => {
    expect(documentCsp('<!doctype html>', { connect: ['http://*.example.test:8080'] })).toContain("connect-src 'self' http://*.example.test:8080;");
  });

  it('adds unsafe-eval to script-src when the caller passes it', () => {
    expect(documentCsp('<!doctype html>', { script: ["'unsafe-eval'"] })).toContain("script-src 'self' 'unsafe-eval';");
  });

  it('refuses a wildcard that is not the whole first label of a domain', () => {
    const refused: string[] = [];
    const wildcards = [
      'https://a.*.example.com',
      'https://*a.example.com',
      'https://**.example.com',
      'https://*.*.example.com',
      '*.example.com',
      'https://*',
      'https://*.',
      'https://*.com',
      'https://*.127.0.0.1',
      'https://example.com:*',
      'https://*.example.com/path',
    ];
    for (const source of wildcards) {
      try {
        documentCsp('<!doctype html>', { connect: [source] });
      } catch (err) {
        if (err instanceof LaunchwrightError && err.code === 'http.csp.invalid' && err.context?.directive === 'connect-src') refused.push(source);
      }
    }
    expect(refused).toEqual(wildcards);
  });

  it('refuses a keyword outside the directive that takes it', () => {
    const refused: string[] = [];
    const cases: [keyof DocumentCspSources, string, string][] = [
      ['script', "'self'", 'script-src'],
      ['script', 'blob:', 'script-src'],
      ['script', "'unsafe-inline'", 'script-src'],
      ['worker', "'unsafe-eval'", 'worker-src'],
      ['worker', 'self', 'worker-src'],
      ['connect', "'self'", 'connect-src'],
      ['img', "'unsafe-eval'", 'img-src'],
      ['media', 'blob:', 'media-src'],
    ];
    for (const [key, source, directive] of cases) {
      try {
        documentCsp('<!doctype html>', { [key]: [source] });
      } catch (err) {
        if (err instanceof LaunchwrightError && err.code === 'http.csp.invalid' && err.context?.directive === directive) refused.push(`${key} ${source}`);
      }
    }
    expect(refused).toEqual(cases.map(([key, source]) => `${key} ${source}`));
  });
});
