// The bundle guard and the tenant console build, with real `vite build` runs of fixture apps that
// use the real page tree.
import { mergeConfig } from 'vite';
import { describe, expect, it } from 'vitest';
import { bundleGuard, forbiddenIn, PLATFORM_PAGES, tenantConsole } from '../../../../src/vite/index.mts';
import { recorder, viteBuild } from '../../../support/vite-build.mts';

async function rejection(p: Promise<unknown>): Promise<Error> {
  return p.then(
    () => {
      throw new Error('expected the build to fail');
    },
    (e: unknown) => e as Error,
  );
}

describe('forbiddenIn', () => {
  it('matches a path part and a RegExp, drops the Vite query, and names the chunk', () => {
    const chunks = [
      { fileName: 'a.js', moduleIds: ['/x/src/console/platform/settings.page.tsx?used', '/x/src/console/shared/roles.page.tsx'] },
      { fileName: 'b.js', moduleIds: ['/x/src/secret/admin.tsx'] },
    ];
    expect(forbiddenIn(chunks, [PLATFORM_PAGES, 'secret/'])).toEqual(['/x/src/console/platform/settings.page.tsx (in a.js)', '/x/src/secret/admin.tsx (in b.js)']);
    expect(forbiddenIn(chunks, ['/nothing/'])).toEqual([]);
  });

  it('refuses an empty forbid list', () => {
    expect(() => bundleGuard({ forbid: [] })).toThrow(/at least one/);
  });
});

describe('tenant console build', () => {
  it('the platform console carries the platform pages in a lazy chunk', async () => {
    const ids: string[] = [];
    await viteBuild('console-app', { plugins: [recorder(ids)] });
    expect(ids.some((id) => PLATFORM_PAGES.test(id))).toBe(true);
    expect(ids.some((id) => id.endsWith('/src/console/shared/roles.page.tsx'))).toBe(true);
    // No server code reaches the browser: the pages import the wire types only.
    expect(ids.filter((id) => /\/(kernel|api|db|rbac|audit|config|http)\/ts\/src\//.test(id) || id.startsWith('node:'))).toEqual([]);
  });

  it('the same tree built with tenantConsole() has no platform page and passes the guard', async () => {
    const ids: string[] = [];
    await viteBuild('console-app', mergeConfig(tenantConsole(), { plugins: [recorder(ids)] }));
    expect(ids.some((id) => id.endsWith('/src/console/shared/roles.page.tsx'))).toBe(true);
    expect(ids.filter((id) => PLATFORM_PAGES.test(id))).toEqual([]);
  });

  it('fails when the tenant flag is missing, so the platform pages stay in the bundle', async () => {
    const err = await rejection(viteBuild('console-app', { plugins: [bundleGuard({ forbid: [PLATFORM_PAGES], bundle: 'tenant console' })] }));
    expect(err.message).toMatch(/tenant console carries \d+ forbidden module/);
    expect(err.message).toContain('src/console/platform/settings.page.tsx');
  });

  it('fails when a tenant entry imports a platform page', async () => {
    const err = await rejection(viteBuild('leaky-app', tenantConsole()));
    expect(err.message).toContain('src/console/platform/settings.page.tsx');
    expect(err.message).not.toContain('online.page.tsx');
  });
});
