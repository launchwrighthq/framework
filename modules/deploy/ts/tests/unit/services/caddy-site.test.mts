import { describe, expect, it } from 'vitest';
import { composeSettings, renderCaddyfile } from '../../../src/index.mts';
import { composeConfig } from '../../support/worlds.mts';

/** The port of the services below. Caddy proxies to it; no test listens on it. */
const WEB_PORT = 3000;
const RANGES = { v4: ['173.245.48.0/20'], v6: ['2400:cb00::/32'] };
const CF = '173.245.48.0/20 2400:cb00::/32';

const settings = (caddy: Record<string, unknown>, services?: Record<string, unknown>) => composeSettings.parse(composeConfig({ caddy, ...(services ? { services } : {}) }));
const PLAIN = 'app.example.com {\n\treverse_proxy web:3000\n}\n';

describe('Caddy site directives', () => {
  it('renders the same Caddyfile for a target that sets none', () => {
    expect(renderCaddyfile(settings({}))).toBe(PLAIN);
  });

  it('answers a path with a fixed status before the proxy, inside a route', () => {
    const text = renderCaddyfile(settings({ sites: { 'app.example.com': { respond: [{ path: ['/internal/*'], status: 404 }] } } }));
    expect(text).toBe(['app.example.com {', '\troute {', '\t\t@answer0 path /internal/*', '\t\trespond @answer0 404', '\t\treverse_proxy web:3000', '\t}', '}', ''].join('\n'));
  });

  it('answers a path regexp, such as the cleaned /internal path and a backslash', () => {
    const text = renderCaddyfile(
      settings({ sites: { 'app.example.com': { respond: [{ pathRegexp: '(?i)^/+internal(/|$)', status: 404 }, { name: 'backslash', pathRegexp: '\\\\', status: 400 }] } } }),
    );
    expect(text).toContain('\t\t@answer0 path_regexp answer0 (?i)^/+internal(/|$)\n\t\trespond @answer0 404');
    expect(text).toContain('\t\t@backslash path_regexp backslash \\\\\n\t\trespond @backslash 400');
  });

  it('sets response headers, removes a header with a leading dash, and compresses', () => {
    const text = renderCaddyfile(settings({ sites: { 'app.example.com': { headers: { 'Strict-Transport-Security': 'max-age=31536000', '-Server': '' }, encode: ['zstd', 'gzip'] } } }));
    expect(text).toContain('\t\theader {\n\t\t\tStrict-Transport-Security "max-age=31536000"\n\t\t\t-Server\n\t\t}\n\t\tencode zstd gzip\n\t\treverse_proxy web:3000');
  });

  it('quotes a header value with a quote and a backslash', () => {
    const text = renderCaddyfile(settings({ sites: { 'app.example.com': { headers: { 'X-Note': 'say "hi" \\ bye' } } } }));
    expect(text).toContain('\t\t\tX-Note "say \\"hi\\" \\\\ bye"');
  });

  it('sets request headers on every proxy of the site, also inside path handlers', () => {
    const split = { web: { port: WEB_PORT, domain: 'app.example.com', paths: ['/api/*'] }, site: { port: WEB_PORT + 1, domain: 'app.example.com' } };
    const text = renderCaddyfile(settings({ sites: { 'app.example.com': { upstreamHeaders: { 'X-Forwarded-For': '{client_ip}' } } } }, split));
    expect(text).toContain('\thandle @web {\n\t\treverse_proxy web:3000 {\n\t\t\theader_up X-Forwarded-For "{client_ip}"\n\t\t}\n\t}');
    expect(text).toContain('\thandle {\n\t\treverse_proxy site:3001 {\n\t\t\theader_up X-Forwarded-For "{client_ip}"\n\t\t}\n\t}');
    expect(text).not.toContain('route');
  });

  it('writes a fixed body with a content type and a status, and a heredoc for several lines', () => {
    const one = renderCaddyfile(settings({ sites: { 'app.example.com': { respond: [{ path: ['/ping'], status: 200, body: 'pong', contentType: 'text/plain' }] } } }));
    expect(one).toContain('\t\t@answer0 path /ping\n\t\theader @answer0 Content-Type "text/plain"\n\t\trespond @answer0 "pong" 200');
    const policy = 'version: STSv1\nmode: testing\nmx: mail.{re.policy.1}\n';
    const many = renderCaddyfile(settings({ sites: { 'app.example.com': { respond: [{ name: 'policy', hostRegexp: '(?i)^mta-sts\\.(.+)$', status: 200, body: policy }] } } }));
    expect(many).toContain('\t\t@policy vars_regexp policy {host} (?i)^mta-sts\\.(.+)$');
    expect(many).toContain('\t\trespond @policy <<LW_BODY\n\t\tversion: STSv1\n\t\tmode: testing\n\t\tmx: mail.{re.policy.1}\n\t\t\n\t\tLW_BODY 200\n');
  });

  it('writes a JSON access log outside the route', () => {
    const text = renderCaddyfile(settings({ sites: { 'app.example.com': { accessLog: true } } }));
    expect(text).toBe('app.example.com {\n\tlog {\n\t\toutput stdout\n\t\tformat json\n\t}\n\treverse_proxy web:3000\n}\n');
  });

  it('puts the Cloudflare lock first, then the answers, headers and the proxy, in one route', () => {
    const text = renderCaddyfile(
      settings({ cloudflareOnly: true, cloudflareRanges: RANGES, sites: { 'app.example.com': { respond: [{ path: ['/internal/*'], status: 404 }], headers: { 'X-Frame-Options': 'DENY' } } } }),
    );
    const route = text.slice(text.indexOf('\troute {'));
    expect(route.split('\n').slice(0, 8)).toEqual(['\troute {', `\t\t@not_cloudflare not remote_ip ${CF}`, '\t\tabort @not_cloudflare', '\t\t@answer0 path /internal/*', '\t\trespond @answer0 404', '\t\theader {', '\t\t\tX-Frame-Options "DENY"', '\t\t}']);
  });
});

describe('Caddy site defaults', () => {
  const services = { web: { port: WEB_PORT, domain: 'app.example.com' }, api: { port: WEB_PORT + 1, domain: 'api.example.com' } };
  const defaults = { headers: { 'X-Frame-Options': 'SAMEORIGIN', 'X-Content-Type-Options': 'nosniff' }, upstreamHeaders: { 'X-Forwarded-For': '{client_ip}' }, respond: [{ path: ['/internal/*'], status: 404 }] };

  it('applies to every site, and hosts with the same routes and effect share one site', () => {
    const shared = settings({ defaults }, { web: { port: WEB_PORT, domains: ['a.example.com', 'b.example.com'] } });
    expect(renderCaddyfile(shared)).toContain('a.example.com, b.example.com {\n\troute {');
    const split = settings({ defaults, sites: { 'b.example.com': { headers: { 'X-Frame-Options': 'DENY' } } } }, { web: { port: WEB_PORT, domains: ['a.example.com', 'b.example.com'] } });
    expect(renderCaddyfile(split)).toContain('b.example.com {\n\troute {');
    expect(renderCaddyfile(split)).toContain('a.example.com {\n\troute {');
  });

  it('lets a site override a header by name, add answers after the defaults, and keep the rest', () => {
    const text = renderCaddyfile(settings({ defaults, sites: { 'api.example.com': { headers: { 'X-Frame-Options': 'DENY' }, respond: [{ path: ['/admin*'], status: 404 }] } } }, services));
    const [web, api] = text.split('\n\n').filter((b) => b.includes('example.com {'));
    expect(web).toContain('X-Frame-Options "SAMEORIGIN"');
    expect(api).toContain('X-Frame-Options "DENY"');
    expect(api).toContain('X-Content-Type-Options "nosniff"');
    expect(api?.indexOf('path /internal/*')).toBeLessThan(api?.indexOf('path /admin*') ?? 0);
  });

  it('leaves out the defaults of a site with inherit = false', () => {
    const text = renderCaddyfile(settings({ defaults, sites: { 'api.example.com': { inherit: false, upstreamHeaders: { 'X-Forwarded-For': '{remote_host}' } } } }, services));
    const api = (text.split('\n\n').find((b) => b.startsWith('api.example.com')) as string).trim();
    expect(api).toBe('api.example.com {\n\treverse_proxy api:3001 {\n\t\theader_up X-Forwarded-For "{remote_host}"\n\t}\n}');
  });
});

describe('Caddy directives of certificate and on-demand sites', () => {
  const mail = { answers: [{ path: ['/admin*'], status: 404 }] };

  it('applies to a certificate site, with request headers on its proxy', () => {
    const text = renderCaddyfile(
      settings({ certificates: [{ host: 'mail.example.com', proxy: 'stalwart:8080' }], sites: { 'mail.example.com': { respond: mail.answers, upstreamHeaders: { 'X-Forwarded-For': '{remote_host}' } } } }),
    );
    expect(text).toContain('mail.example.com {\n\troute {\n\t\t@answer0 path /admin*\n\t\trespond @answer0 404\n\t\treverse_proxy stalwart:8080 {\n\t\t\theader_up X-Forwarded-For "{remote_host}"\n\t\t}\n\t}\n}');
  });

  it('applies to the on-demand site, keeping tls outside the route', () => {
    const text = renderCaddyfile(
      settings({ onDemandTls: { ask: 'http://web:3000/ok', proxy: 'stalwart:8080' }, sites: { 'https://': { respond: mail.answers, headers: { 'X-Frame-Options': 'DENY' } } } }),
    );
    expect(text).toContain('https:// {\n\ttls {\n\t\ton_demand\n\t}\n\troute {\n\t\t@answer0 path /admin*\n\t\trespond @answer0 404\n\t\theader {\n\t\t\tX-Frame-Options "DENY"\n\t\t}\n\t\treverse_proxy stalwart:8080\n\t}\n}');
  });

  it('keeps the Cloudflare lock off these sites', () => {
    const text = renderCaddyfile(settings({ cloudflareOnly: true, cloudflareRanges: RANGES, certificates: ['mail.example.com'], sites: { 'mail.example.com': { headers: { 'X-A': 'b' } } } }));
    expect(text).toContain('mail.example.com {\n\troute {\n\t\theader {\n\t\t\tX-A "b"\n\t\t}\n\t\trespond 404\n\t}\n}');
  });
});

describe('Caddy site validation', () => {
  it('refuses a site key that names no host, and names the hosts it could use', () => {
    const error = composeSettings.safeParse(composeConfig({ caddy: { sites: { 'ghost.example.com': { accessLog: true } } } })).error?.issues[0];
    expect(error?.path).toEqual(['caddy', 'sites', 'ghost.example.com']);
    expect(error?.message).toContain('app.example.com');
  });

  it('refuses the on-demand key without on-demand TLS', () => {
    expect(composeSettings.safeParse(composeConfig({ caddy: { sites: { 'https://': { accessLog: true } } } })).success).toBe(false);
  });

  it('refuses an answer with no matcher, two regexps, a content type without a body and an unknown key', () => {
    const answer = (a: Record<string, unknown>) => composeSettings.safeParse(composeConfig({ caddy: { sites: { 'app.example.com': { respond: [a] } } } })).success;
    expect(answer({ status: 404 })).toBe(false);
    expect(answer({ pathRegexp: 'a', hostRegexp: 'b', status: 404 })).toBe(false);
    expect(answer({ path: ['/a'], status: 200, contentType: 'text/plain' })).toBe(false);
    expect(answer({ path: ['/a'], status: 404, extra: 1 })).toBe(false);
    expect(answer({ path: ['/a'], status: 404 })).toBe(true);
  });

  it('refuses a header name that is no name', () => {
    expect(composeSettings.safeParse(composeConfig({ caddy: { defaults: { headers: { 'bad name': 'x' } } } })).success).toBe(false);
  });
});
