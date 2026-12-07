import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { UserConfig } from 'vite';
import { describe, expect, it } from 'vitest';
import { assetPath, documentBudget, type DocumentBudgetOptions, measureDocument, minifyHtml, readDocumentTags } from '../../../src/index.mts';
import { outDir, rejection, viteBuild } from '../../support/build.mts';

describe('readDocumentTags', () => {
  it('reads scripts, preloads and stylesheets in any attribute order and quote style', () => {
    const html =
      '<script src="/a.js" type="module"></script><script type=module crossorigin src=/b.js></script><script>inline()</script>' +
      "<link href='/c.js' rel='modulepreload'><link crossorigin rel=\"modulepreload\" href=\"/d.js\">" +
      '<link rel="stylesheet" href="/e.css"><link href="/f.css" rel="preload stylesheet"><link rel="icon" href="/g.svg">';
    expect(readDocumentTags(html)).toEqual({
      scripts: ['/a.js', '/b.js'],
      preloads: ['/c.js', '/d.js'],
      stylesheets: ['/e.css', '/f.css'],
    });
  });
});

describe('assetPath', () => {
  it('maps an href to a path in the output folder', () => {
    expect(assetPath('/assets/a.js', '/', 'index.html')).toBe('assets/a.js');
    expect(assetPath('/app/assets/a.js?v=1', '/app/', 'index.html')).toBe('assets/a.js');
    expect(assetPath('./assets/a.js', './', 'index.html')).toBe('assets/a.js');
    expect(assetPath('../assets/a.js', './', 'nested/index.html')).toBe('assets/a.js');
    expect(assetPath('https://cdn.test/x/assets/a.js', 'https://cdn.test/x/', 'index.html')).toBe('assets/a.js');
    expect(assetPath('https://other.test/sdk.js', '/', 'index.html')).toBeNull();
    expect(assetPath('//other.test/sdk.js', '/', 'index.html')).toBeNull();
  });
});

describe('measureDocument', () => {
  it('weighs each local script once and lists external ones', () => {
    const html = '<script type="module" src="/a.js"></script><link rel="modulepreload" href="/a.js"><script src="https://x.test/s.js"></script>';
    const read = (path: string): Buffer => Buffer.from(path === 'a.js' ? 'x'.repeat(10_000) : '');
    const m = measureDocument(html, read, { base: '/', document: 'index.html', compression: 'gzip' });
    expect(m.external).toEqual(['https://x.test/s.js']);
    expect(m.scriptBytes).toBeGreaterThan(0);
    expect(m.scriptBytes).toBeLessThan(100);
  });

  it('lists a Partytown script and does not weigh it', () => {
    const html = '<script src="/tg/~partytown/partytown.js"></script>';
    const read = (path: string): Buffer => {
      throw new Error(`read ${path}`);
    };
    const m = measureDocument(html, read, { base: '/tg/', document: 'index.html', compression: 'brotli' });
    expect([m.scripts, m.scriptBytes, m.external]).toEqual([['/tg/~partytown/partytown.js'], 0, []]);
  });
});

/** The vanilla fixture with `greet.js` cut into its own chunk, so the document gets one modulepreload. */
function config(budget: DocumentBudgetOptions, dir: string): UserConfig {
  return {
    build: {
      outDir: dir,
      emptyOutDir: true,
      rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'greet', test: /greet\.js$/ }] } } },
    },
    plugins: [minifyHtml(), documentBudget(budget)],
  };
}

async function failure(budget: DocumentBudgetOptions, nodeEnv?: string): Promise<LaunchwrightError> {
  const err = await rejection(viteBuild('vanilla', config(budget, await outDir()), nodeEnv ? { nodeEnv } : {}));
  return err as unknown as LaunchwrightError;
}

describe('documentBudget plugin', () => {
  it('passes a document inside the default budget', async () => {
    await expect(viteBuild('vanilla', config({}, await outDir()))).resolves.toBeUndefined();
  });

  it('fails the build and names every breach with the measured numbers', async () => {
    const err = await failure({ scriptKbBrotli: 0.1, maxPreloads: 0, maxStylesheets: 0 });
    expect(err.message).toContain('index.html is over budget:');
    expect(err.message).toContain('1 modulepreload links, budget 0');
    expect(err.message).toContain('1 stylesheets, budget 0');
    expect(err.message).toMatch(/KiB \(\d+ bytes\) of brotli script, budget 0\.1 KiB/);
    expect(err.message).toMatch(/measured: 1 preloads, 1 stylesheets, [\d.]+ KiB brotli over 2 scripts/);
  });

  it('fails on a forbidden chunk by name and by RegExp', async () => {
    const byName = await failure({ forbiddenChunks: ['greet'] });
    expect(byName.message).toMatch(/\/assets\/greet-[\w-]+\.js is a forbidden chunk \(greet\)/);
    const byRegExp = await failure({ forbiddenChunks: [/\/greet-/] });
    expect(byRegExp.message).toContain('is a forbidden chunk (/\\/greet-/)');
  });

  it('passes when a forbidden chunk is lazy', async () => {
    await expect(viteBuild('vanilla', config({ forbiddenChunks: ['lazy'], forbiddenStrings: ['lw-fixture-lazy'] }, await outDir()))).resolves.toBeUndefined();
  });

  it('fails on a forbidden string in a document script', async () => {
    const err = await failure({ forbiddenStrings: ['lw-fixture-entry'] });
    expect(err.message).toMatch(/\/assets\/index-[\w-]+\.js holds the forbidden string "lw-fixture-entry"/);
  });

  it('refuses a build that is not a production build', async () => {
    const err = await failure({}, 'test');
    expect(err.message).toContain('checks the production document');
    await viteBuild('vanilla', config({ requireProduction: false }, await outDir()), { nodeEnv: 'test' });
  });

  it('fails with a clear message when the document is missing', async () => {
    const err = await failure({ document: 'landing.html' });
    expect(err.message).toContain('checks landing.html, and this build wrote no such file');
  });
});
