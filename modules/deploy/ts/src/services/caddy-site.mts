// The per-site directives of a Caddyfile: answers with a fixed status or body, response headers,
// request headers to the upstream, compression and the access log.
import { z } from '@launchwrighthq/kernel';

/** The marker of a heredoc body. A body line may not equal it. */
const HEREDOC = 'LW_BODY';

/** The site key of the catch-all site of `caddy.onDemandTls`. */
export const ON_DEMAND_SITE = 'https://';

const headerName = z.string().regex(/^-?[A-Za-z0-9-]+$/, 'must be a header name, with a leading - to remove it');

/** A request that Caddy answers itself, before any handler of the site runs. */
export const siteAnswer = z
  .strictObject({
    /** The name of the Caddy matcher. A body reads a regexp group as `{re.<name>.1}`. Default `answer<n>`, `n` from 0 in the written order. */
    name: z.string().regex(/^[a-z][a-z0-9_]*$/).optional(),
    /** Path matchers (`/internal/*`). Caddy ignores case and merges repeated slashes. */
    path: z.array(z.string().startsWith('/')).default([]),
    /** A regexp on the cleaned request path, such as `(?i)^/+internal(/|$)`. */
    pathRegexp: z.string().min(1).optional(),
    /** A regexp on the request host. */
    hostRegexp: z.string().min(1).optional(),
    status: z.number().int().min(100).max(599),
    /** The response body. A `{re.<name>.1}` placeholder reads a group of `pathRegexp` or `hostRegexp`. */
    body: z.string().optional(),
    /** The `Content-Type` of the body. */
    contentType: z.string().min(1).optional(),
  })
  .refine((a) => a.path.length > 0 || a.pathRegexp !== undefined || a.hostRegexp !== undefined, { message: 'an answer needs path, pathRegexp or hostRegexp' })
  .refine((a) => a.pathRegexp === undefined || a.hostRegexp === undefined, { message: 'name one regexp: pathRegexp or hostRegexp' })
  .refine((a) => a.contentType === undefined || a.body !== undefined, { message: 'contentType needs a body', path: ['contentType'] })
  .refine((a) => a.body === undefined || !a.body.split('\n').includes(HEREDOC), { message: `a body line may not be ${HEREDOC}`, path: ['body'] });
export type SiteAnswer = z.infer<typeof siteAnswer>;

/** The directives that one site, or every site, adds. */
export const siteDirectives = z.strictObject({
  /** Answers that run first, in the written order, before the handlers. */
  respond: z.array(siteAnswer).default([]),
  /** Response headers by name. A name with a leading `-` and any value removes the header. A value may hold Caddy placeholders. */
  headers: z.record(headerName, z.string()).default({}),
  /** Request headers that every `reverse_proxy` of the site sets, such as `X-Forwarded-For = "{client_ip}"`. */
  upstreamHeaders: z.record(headerName, z.string()).default({}),
  /** Response compression: `zstd`, `gzip`. */
  encode: z.array(z.enum(['zstd', 'gzip'])).default([]),
  /** A JSON access log on stdout. */
  accessLog: z.boolean().optional(),
});
export type SiteDirectives = z.infer<typeof siteDirectives>;

/** The directives of one site, with `inherit` to leave out the defaults. */
export const siteEntry = siteDirectives.extend({
  /** `false`: the site takes none of `caddy.defaults`. */
  inherit: z.boolean().default(true),
});

/** The settings of the site directives: one table for every site and one table per site. */
export const siteSettings = z.object({
  /** Directives of every site. A site adds to them: its answers come after, and its headers win by name. */
  defaults: siteDirectives.prefault({}),
  /** Directives by site key: a host name of a service, a `certificates` host, or `https://` for the on-demand site. */
  sites: z.record(z.string().min(1), siteEntry).default({}),
});

export const NO_DIRECTIVES: SiteDirectives = { respond: [], headers: {}, upstreamHeaders: {}, encode: [] };

/** The directives of host `host`: `defaults` with the entry of the site on top. */
export function effectiveSite(s: z.infer<typeof siteSettings>, host: string): SiteDirectives {
  const own = s.sites[host];
  const base = s.defaults;
  if (own === undefined) return base;
  if (!own.inherit) return own;
  return {
    respond: [...base.respond, ...own.respond],
    headers: { ...base.headers, ...own.headers },
    upstreamHeaders: { ...base.upstreamHeaders, ...own.upstreamHeaders },
    encode: own.encode.length > 0 ? own.encode : base.encode,
    ...(own.accessLog === undefined ? (base.accessLog === undefined ? {} : { accessLog: base.accessLog }) : { accessLog: own.accessLog }),
  };
}

/** True when a site has a directive that must keep its order, so the site body goes in a `route`. */
export function hasDirectives(d: SiteDirectives): boolean {
  return d.respond.length > 0 || Object.keys(d.headers).length > 0 || d.encode.length > 0;
}

/** A Caddy quoted string for one line. */
function quote(value: string): string {
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

/** The lines of one answer: its named matcher, then the `respond`. */
function answerLines(a: SiteAnswer, index: number): string[] {
  const name = a.name ?? `answer${index}`;
  const lines: string[] = [];
  const head = `@${name}`;
  if (a.hostRegexp !== undefined) lines.push(`${head} vars_regexp ${name} {host} ${a.hostRegexp}`);
  else if (a.pathRegexp !== undefined) lines.push(`${head} path_regexp ${name} ${a.pathRegexp}`);
  else lines.push(`${head} path ${a.path.join(' ')}`);
  if (a.contentType !== undefined) lines.push(`header ${head} Content-Type ${quote(a.contentType)}`);
  if (a.body === undefined) lines.push(`respond ${head} ${a.status}`);
  else if (!a.body.includes('\n')) lines.push(`respond ${head} ${quote(a.body)} ${a.status}`);
  else lines.push(`respond ${head} <<${HEREDOC}`, ...a.body.split('\n'), `${HEREDOC} ${a.status}`);
  return lines;
}

/** The lines that go first in a site body: the answers, the response headers and the compression. */
export function siteBodyLines(d: SiteDirectives): string[] {
  const lines = d.respond.flatMap(answerLines);
  const headers = Object.entries(d.headers);
  if (headers.length > 0) lines.push('header {', ...headers.map(([k, v]) => (k.startsWith('-') ? `\t${k}` : `\t${k} ${quote(v)}`)), '}');
  if (d.encode.length > 0) lines.push(`encode ${d.encode.join(' ')}`);
  return lines;
}

/** The `reverse_proxy` lines for `target`, with the request headers of the site. */
export function proxyLines(target: string, d: SiteDirectives): string[] {
  const headers = Object.entries(d.upstreamHeaders);
  if (headers.length === 0) return [`reverse_proxy ${target}`];
  return [`reverse_proxy ${target} {`, ...headers.map(([k, v]) => `\theader_up ${k} ${quote(v)}`), '}'];
}

/** The access log block, outside any `route`: `log` is no handler. */
export function accessLogLines(d: SiteDirectives): string[] {
  return d.accessLog === true ? ['log {', '\toutput stdout', '\tformat json', '}'] : [];
}
