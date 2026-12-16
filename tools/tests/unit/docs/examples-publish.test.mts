import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { DEEP_LINK_KEY, redirectScript, restoreScript, withHeadScript } from '../../../docs/examples-publish.mts';

/** Runs the body of a `<script>` tag in a context with a fake location, history and session storage. */
function run(script: string, url: string, stored: Record<string, string> = {}): { stored: Record<string, string>; replaced: string[]; pushed: string[] } {
  const at = new URL(url);
  const replaced: string[] = [];
  const pushed: string[] = [];
  const sessionStorage = {
    getItem: (k: string) => stored[k] ?? null,
    setItem: (k: string, v: string) => void (stored[k] = v),
    removeItem: (k: string) => void delete stored[k],
  };
  const location = { pathname: at.pathname, search: at.search, hash: at.hash, replace: (to: string) => void replaced.push(to) };
  const history = { replaceState: (_s: unknown, _t: string, to: string) => void pushed.push(to) };
  runInNewContext(script.replace(/^<script[^>]*>|<\/script>$/g, ''), { location, history, sessionStorage });
  return { stored, replaced, pushed };
}

describe('redirectScript', () => {
  it('sends a deep link of an example to its base with the path kept', () => {
    const out = run(redirectScript(['/framework/examples/admin/']), 'https://site.test/framework/examples/admin/users?page=2#top');
    expect(out.replaced).toEqual(['/framework/examples/admin/']);
    expect(out.stored).toEqual({ [DEEP_LINK_KEY]: '/framework/examples/admin/users?page=2#top' });
  });

  it('leaves a missing docs page to the docs 404 page', () => {
    const out = run(redirectScript(['/framework/examples/admin/']), 'https://site.test/framework/guide/nothing');
    expect(out).toEqual({ stored: {}, replaced: [], pushed: [] });
  });
});

describe('restoreScript', () => {
  it('puts the kept deep link back as the URL of the example', () => {
    const out = run(restoreScript('/framework/examples/admin/'), 'https://site.test/framework/examples/admin/', { [DEEP_LINK_KEY]: '/framework/examples/admin/users' });
    expect(out.pushed).toEqual(['/framework/examples/admin/users']);
    expect(out.stored).toEqual({});
  });

  it('drops a kept link of another example', () => {
    const out = run(restoreScript('/framework/examples/admin/'), 'https://site.test/framework/examples/admin/', { [DEEP_LINK_KEY]: '/framework/examples/client/app/profile' });
    expect(out.pushed).toEqual([]);
    expect(out.stored).toEqual({});
  });
});

describe('withHeadScript', () => {
  it('puts the script first in the head once', () => {
    const script = restoreScript('/b/');
    const once = withHeadScript('<html><head><title>x</title></head></html>', script);
    expect(once).toBe(`<html><head>${script}<title>x</title></head></html>`);
    expect(withHeadScript(once, script)).toBe(once);
  });
});
