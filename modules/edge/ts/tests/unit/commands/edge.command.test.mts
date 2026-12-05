// `lw edge plan|apply|purge` and the usage of `lw edge build`, against the fake provider and recorded Cloudflare exchanges.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeDrivers } from '../../../src/services/fake-drivers.mts';
import { builtinDrivers, EdgeManager, edgeCommand, edgeConfig, type ProviderDrivers } from '../../../src/index.mts';
import { FakeDnsDriver, FakePurgeDriver, readReplayFile, replayFetch } from '../../../src/testing/index.mts';
import { run } from '../../support/command.mts';
import { recorded } from '../../support/providers.mts';

function project(files: Record<string, string>): string {
  const cwd = mkdtempSync(join(tmpdir(), 'lw-edge-cmd-'));
  mkdirSync(join(cwd, 'deploy', 'edge'), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(cwd, 'deploy', 'edge', name), text);
  return cwd;
}

/** A manager whose built-in drivers are the real table, with the fake provider drivers kept per test. */
function manager(config: Record<string, unknown> = {}, extra: Record<string, ProviderDrivers> = {}, fetchFn?: typeof fetch): EdgeManager {
  const drivers = { ...builtinDrivers(), ...extra };
  return new EdgeManager(edgeConfig.parse(config), undefined, { drivers, ...(fetchFn ? { fetch: fetchFn } : {}) });
}

const DNS = `[dns]
provider = "fake"
records = [ { type = "A", name = "www.example.test", content = "203.0.113.10" } ]
`;

describe('lw edge plan', () => {
  it('prints a create for a missing resource and exits 0', async () => {
    const cwd = project({ 'production.toml': DNS });
    const r = await run(['plan'], cwd, manager());
    expect([r.code, r.err.join('\n')]).toEqual([0, expect.any(String)]);
    expect(r.out).toEqual([
      `plan production (${join(cwd, 'deploy', 'edge', 'production.toml')})`,
      '  dns via fake: 1 change',
      '    + record A www.example.test: {"content":"203.0.113.10","ttl":300}',
      '  summary: 1 to change, 0 not supported, 0 failed',
    ]);
  });

  it('names the providers that support a capability that the chosen provider lacks, and exits 1', async () => {
    const r = await run(['plan'], project({ 'production.toml': '[kv]\nprovider = "bunny"\nnamespace = "sessions"\n' }), manager());
    expect(r.code).toBe(1);
    expect(r.out[1]).toBe('  kv via bunny: NOT SUPPORTED. Provider "bunny" does not support the edge capability "kv". Providers that support kv: cloudflare, fastly.');
    expect(r.out.at(-1)).toBe('  summary: 0 to change, 1 not supported, 0 failed');
  });

  it('notes framework code for signed URLs on Cloudflare', async () => {
    const m = manager({ providers: { cloudflare: { apiToken: 't', signingKey: 'k'.repeat(32) } } });
    const r = await run(['plan'], project({ 'p.toml': '[signedUrl]\nprovider = "cloudflare"\n' }), m);
    expect(r.out[1]).toBe('  signedUrl via cloudflare: no change (framework code: the edge app checks the token)');
  });

  it('reports a driver without its config key as failed and exits 1', async () => {
    const r = await run(['plan'], project({ 'p.toml': '[purge]\nprovider = "cloudflare"\n' }), manager());
    expect(r.code).toBe(1);
    expect(r.out[1]).toBe('  purge via cloudflare: ERROR Cannot build the cloudflare driver of the edge capability "purge": "apiToken": Invalid input: expected string, received undefined');
  });

  it('names the file and the key of a bad desired state', async () => {
    const r = await run(['plan'], project({ 'p.toml': '[dns]\nprovider = "fake"\nrecords = [ { type = "SRV", name = "x", content = "y" } ]\n' }), manager());
    expect(r.code).toBe(1);
    expect(r.err[0]).toMatch(/p\.toml: dns\.records\.0\.type /);
  });

  it('plans one stack with --stack and fails for a missing one', async () => {
    const cwd = project({ 'production.toml': DNS, 'staging.toml': DNS });
    const both = await run(['plan'], cwd, manager());
    expect(both.out.filter((l) => l.startsWith('plan '))).toHaveLength(2);
    const one = await run(['plan', '--stack', 'staging'], cwd, manager());
    expect(one.out[0]).toMatch(/^plan staging /);
    const none = await run(['plan', '--stack', 'qa'], cwd, manager());
    expect(none.code).toBe(1);
    expect(none.err[0]).toMatch(/No desired state file .*qa\.toml/);
  });
});

describe('lw edge apply', () => {
  it('writes the changes, and a second plan shows no change', async () => {
    const dns = new FakeDnsDriver();
    const m = manager({}, { fake: { ...fakeDrivers, dns: () => dns } });
    const cwd = project({ 'production.toml': DNS });
    const r = await run(['apply'], cwd, m);
    expect([r.code, r.err.join('\n')]).toEqual([0, expect.any(String)]);
    expect(r.out).toEqual([expect.stringMatching(/^apply production /), '  dns via fake: wrote 1', '  done: 1 written']);
    expect((await run(['plan'], cwd, m)).out[1]).toBe('  dns via fake: no change');
  });

  it('refuses the whole stack before any write when one capability names a provider without it', async () => {
    const dns = new FakeDnsDriver();
    const m = manager({}, { fake: { ...fakeDrivers, dns: () => dns } });
    const r = await run(['apply'], project({ 'production.toml': `${DNS}\n[video]\nprovider = "fastly"\n` }), m);
    expect(r.code).toBe(1);
    expect(r.err[0]).toContain('apply refused, nothing was written');
    expect(r.err[0]).toContain('Provider "fastly" does not support the edge capability "video". Providers that support video: bunny, cloudflare.');
    expect(dns.writes).toBe(0);
    expect(dns.state.size).toBe(0);
  });

  it('needs --stack when the folder has more than one stack', async () => {
    const r = await run(['apply'], project({ 'a.toml': DNS, 'b.toml': DNS }), manager());
    expect(r.code).toBe(2);
    expect(r.err[0]).toBe('lw edge: apply writes one stack; pass --stack (a, b)');
  });

  it('applies recorded Cloudflare DNS changes through the driver', async () => {
    const file = readReplayFile(recorded('cloudflare', 'dns'));
    const replay = replayFetch(file.cases['apply makes the provider state match the desired state'] ?? []);
    const m = manager({ providers: { cloudflare: { apiToken: 'test-cloudflare-token', zoneId: '023e105f4ecef8ad9ca31a8372d0c353' } } }, {}, replay.fetch);
    const cwd = project({ 'production.toml': DNS.replace('provider = "fake"', 'provider = "cloudflare"') });
    const r = await run(['apply'], cwd, m);
    expect([r.code, r.err.join('\n')]).toEqual([0, expect.any(String)]);
    expect(r.out[1]).toBe('  dns via cloudflare: wrote 1');
    // The third exchange is the check read of the contract case; apply reads once and writes once.
    expect(replay.calls.map((c) => c.method)).toEqual(['GET', 'PUT']);
  });
});

describe('lw edge purge', () => {
  it('purges URLs, tags or everything through the configured provider', async () => {
    const purge = new FakePurgeDriver();
    const m = manager({ capabilities: { purge: 'fake' } }, { fake: { ...fakeDrivers, purge: () => purge } });
    const cwd = project({});
    expect((await run(['purge', '--url', 'https://cdn.example.test/a.css,https://cdn.example.test/b.js'], cwd, m)).out).toEqual(['purged 2 URLs on fake']);
    expect((await run(['purge', '--tag', 'home', '--tag', 'article-42'], cwd, m)).out).toEqual(['purged 2 tags on fake']);
    expect((await run(['purge', '--all'], cwd, m)).out).toEqual(['purged everything on fake']);
    expect(purge.purged).toEqual([{ urls: ['https://cdn.example.test/a.css', 'https://cdn.example.test/b.js'] }, { tags: ['home', 'article-42'] }, { all: true }]);
  });

  it('takes the provider and options of the [purge] table of a stack', async () => {
    const file = readReplayFile(recorded('cloudflare', 'purge'));
    const replay = replayFetch(file.cases['purges everything'] ?? []);
    const m = manager({ providers: { cloudflare: { apiToken: 'test-cloudflare-token' } } }, {}, replay.fetch);
    const cwd = project({ 'production.toml': '[purge]\nprovider = "cloudflare"\noptions = { zoneId = "023e105f4ecef8ad9ca31a8372d0c353" }\n' });
    const r = await run(['purge', '--all', '--stack', 'production'], cwd, m);
    expect([r.code, r.err.join('\n')]).toEqual([0, expect.any(String)]);
    expect(r.out).toEqual(['purged everything on cloudflare']);
    replay.assertDone();
  });

  it('needs exactly one target', async () => {
    const r = await run(['purge', '--all', '--tag', 'x'], project({}), manager());
    expect(r.code).toBe(2);
    expect(r.err[0]).toBe('lw edge: purge needs exactly one of --url, --tag or --all');
  });

  it('names the unset capability when no provider is configured', async () => {
    const r = await run(['purge', '--all'], project({}), manager());
    expect(r.code).toBe(1);
    expect(r.err[0]).toBe('lw edge: No provider is set for the edge capability "purge". Set edge.capabilities.purge.');
  });
});

describe('lw edge build', () => {
  it('prints the usage for an unknown target or subcommand', async () => {
    expect((await run(['build', '--target', 'lambda', '--entry', 'x.mts'], tmpdir())).code).toBe(2);
    const r = await run(['publish'], tmpdir());
    expect(r.code).toBe(2);
    expect(r.err[0]).toBe('lw edge: unknown subcommand publish');
  });

  it('says that plan needs the project app', async () => {
    const r = await run(['plan'], tmpdir());
    expect(r.code).toBe(1);
    expect(r.err[0]).toMatch(/needs the booted project app/);
  });
});

/** A probe host: `/` answers the shell, the route answers `route`, a missing asset answers `asset`. */
function host(route: () => Response, asset: () => Response): typeof fetch {
  return async (input) => {
    const path = new URL(String(input)).pathname;
    if (path === '/lw-probe-route') return route();
    if (path.startsWith('/static/') || path.startsWith('/assets/')) return asset();
    return new Response('<p>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
  };
}

const shell = () => new Response('<p>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
const notFound = () => new Response('not found', { status: 404, headers: { 'content-type': 'text/plain' } });

async function probe(args: string[], fetchFn: typeof fetch, config?: Record<string, unknown>): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await edgeCommand.run(['probe', ...args], { cwd: tmpdir(), out: (l) => out.push(l), err: (l) => err.push(l), fetch: fetchFn, ...(config ? { config } : {}) });
  return { code, out, err };
}

describe('lw edge probe', () => {
  it('passes on a host that serves the shell and a native 404', async () => {
    const r = await probe(['https://app.example.test'], host(shell, notFound));
    expect(r).toEqual({
      code: 0,
      err: [],
      out: [
        'ok   https://app.example.test/ 200 text/html; charset=utf-8',
        'ok   https://app.example.test/lw-probe-route 200 text/html; charset=utf-8',
        'ok   https://app.example.test/assets/lw-probe-missing.js 404 text/plain',
      ],
    });
  });

  it('fails with the location on a redirect of the route', async () => {
    const r = await probe(['https://app.example.test'], host(() => new Response(null, { status: 307, headers: { location: '/' } }), notFound));
    expect(r.code).toBe(1);
    expect(r.out[1]).toBe('FAIL https://app.example.test/lw-probe-route 307 location / (redirect loop risk)');
  });

  it('fails on the shell answer for a missing asset', async () => {
    const r = await probe(['https://app.example.test'], host(shell, shell));
    expect(r.code).toBe(1);
    expect(r.out[2]).toBe('FAIL https://app.example.test/assets/lw-probe-missing.js 200 text/html; charset=utf-8 (shell served for a missing asset)');
  });

  it('takes the URLs and the prefix of section edge.assets when no URL is given', async () => {
    const r = await probe([], host(shell, notFound), { edge: { assets: { prefix: '/static/', probe: ['https://a.example.test', 'https://b.example.test'] } } });
    expect(r.code).toBe(0);
    expect(r.out.filter((l) => l.includes('lw-probe-missing'))).toEqual([
      'ok   https://a.example.test/static/lw-probe-missing.js 404 text/plain',
      'ok   https://b.example.test/static/lw-probe-missing.js 404 text/plain',
    ]);
  });

  it('prints the results as JSON with --json', async () => {
    const r = await probe(['https://app.example.test', '--json'], host(shell, notFound));
    expect(JSON.parse(r.out[0] ?? '')).toMatchObject([{ url: 'https://app.example.test', ok: true }]);
  });

  it('refuses a run with no URL and no edge.assets.probe', async () => {
    const r = await probe([], host(shell, notFound));
    expect(r.code).toBe(2);
    expect(r.err[0]).toBe('lw edge: probe needs a URL, or URLs in edge.assets.probe');
  });
});
