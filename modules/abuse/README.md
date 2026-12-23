# abuse

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/abuse` protects the sign-up and other open doors of a Launchwright project. It
gives a sign-up risk score with pluggable signals, a disposable email domain list, captcha
verifiers, bot detection middleware for `http`, and data retention jobs. Spec section 2.11.4
(`abuse` row) describes it. The module is TS only.

| Part | Exports |
|---|---|
| Risk score | token `RISK` (`RiskService`), `defineRiskSignal`, `defineMismatchSignal`, `builtinSignals`, `decide`, `subnetOf` |
| Disposable domains | token `DISPOSABLE` (`DisposableDomains`), `isDisposable`, `renderList`, `parseList`, `BUNDLED_LIST` |
| Captcha | token `CAPTCHA` (`CaptchaManager`), drivers `turnstile`, `hcaptcha`, `fake` |
| Bot detection | token `BOT_DETECTOR` (`BotDetector`), `botGuard`, `botVerdict`, `headerVerdict` |
| Retention | token `RETENTION` (`RetentionService`), job `retentionJob` (`abuse.retention`), `RETENTION_LOCK` |
| Command | `abuseCommand`: `lw abuse disposable update` |
| Checks | `@launchwrighthq/abuse/checks`: the risk score, the disposable list and the captcha drivers without the framework app. See "Checks without the framework" |
| Testing | `@launchwrighthq/abuse/testing`: `captchaContract`, `captchaTokens`, `FakeCaptchaVerifier` |

The provider `abuseProvider` needs the `db`, `cache` and `queue` providers. The `http` package
gives `safeFetch` and `RATE_POLICIES`. The `http` provider is necessary only for `botGuard`.

`db`, `cache`, `queue`, `http` and `audit` are optional peer dependencies of the npm package.
`lw add abuse` installs the first four, because `module.toml` requires them. The package root
loads each one through `optionalPeer` once, when the root loads. A missing peer throws
`abuse.peer.missing` with the package name when the provider, `RetentionService.runExclusive` or
the command needs it.

## Checks without the framework

`@launchwrighthq/abuse/checks` is for an app that does not run the kernel app, such as a backend
with its own server and database. It loads no file of `db`, `cache`, `queue` or `http`. Of the
kernel it loads only the subpaths `clock`, `driver`, `errors`, `fetch`, `ip` and `zod-mode`. An npm
install of `@launchwrighthq/abuse` gets `@launchwrighthq/kernel` (with `zod` 4 and `smol-toml`) and
`drizzle-orm`, and no optional peer. The kernel peer `vitest` is optional too.

| Part | Exports of `./checks` |
|---|---|
| Disposable domains | `isDisposable`, `DisposableDomains`, `domainOf`, `withParents`, `isDomainName`, `parseList`, `renderList`, `BUNDLED_LIST`, `DEFAULT_LIST_URL` |
| Risk score | `RiskService`, `builtinSignals`, `decide`, `defineRiskSignal`, `defineMismatchSignal`, `subnetOf`, and the types `RiskConfig`, `RiskCounter`, `RiskPolicies`, `RiskInput`, `RiskScore` and more |
| Captcha | `TurnstileVerifier`, `HcaptchaVerifier`, `FakeCaptchaVerifier`, their config schemas and reason maps, `CAPTCHA_REASONS`, `MAX_TOKEN_LENGTH` |
| User agents | `isAutomationAgent`, `isCrawlerAgent` |
| Config | `abuseConfig`, `COMMON_DOMAINS` |

The root export `.` gives the same names, plus the provider, the tokens, `botGuard`, retention and
the command. Use `.` in a framework project and `./checks` everywhere else.

```ts
import { abuseConfig, DisposableDomains, RiskService, TurnstileVerifier } from '@launchwrighthq/abuse/checks';

const { risk } = abuseConfig.parse({ risk: { thresholds: { review: 40 } } });
const scores = new RiskService({ disposable: new DisposableDomains(), cache: counters }, risk);
const captcha = new TurnstileVerifier({ secret: turnstileSecret, hostnames: ['app.example.com'] });

const verdict = await captcha.verify(token, ip);
const score = await scores.score({ ip, email, userAgent });
```

`cache` is any object with `incr(key, by, ttlMs)` and `get(key)` (`RiskCounter`), for example a
table in your own database. Without it, the velocity signals do not fire. `policies` takes an
object with `has`, `take` and `peek` (`RiskPolicies`). The config schema uses the `zod` 4 of the
kernel, so a project on `zod` 3 parses with `abuseConfig` and never mixes the two schemas.

## Risk score

```ts
const risk = await app.get(RISK).score({ ip: ctx.ip, email, userAgent, country, signals: { claimedCountry } });
// { score: 70, reasons: ['disposable_email', 'tor_exit'], decision: 'block', points: { disposable_email: 50, tor_exit: 20 } }
```

`score` runs each signal in order. A signal check gives `true` (all of its weight), `false`
(nothing), or a number from 0 to 1 (that part of the weight). The score is the sum, capped at 100.
`reasons` are the ids of the signals that gave points. The decision comes from
`abuse.risk.thresholds`: `block` from `block`, `review` from `review`, else `allow`.

| Signal | Weight | Fires when |
|---|---|---|
| `disposable_email` | 50 | The email domain, or a parent domain, is on the disposable list. |
| `ip_velocity` | 30 | Sign-ups from this address in the current hour pass `ipPerHour`. |
| `subnet_velocity` | 20 | Sign-ups from this `/24` (IPv6: `/64`) in the current hour pass `subnetPerHour`. |
| `domain_velocity` | 20 | Sign-ups with this email domain in the current hour pass `domainPerHour`. The domains of `commonDomains` never count. |
| `user_agent_missing` | 25 | The user agent is empty. |
| `user_agent_bot` | 40 | The user agent names an HTTP library or a headless browser. |
| `tor_exit` | 20 | `country` is `T1` (the Cloudflare code for Tor). |
| `country_mismatch` | 15 | `country` and `signals.claimedCountry` are both set and differ. |
| `email_digits` | 10 | The local part ends in 3 digits or more. |

- Each `score` call counts the sign-up in fixed one-hour windows on the cache (keys
  `abuse:risk:<ip|subnet|domain>:<value>:<hour>`). `score(input, { record: false })` reads the
  counts without a new count. A cache outage gives no counts, so the velocity signals do not fire.
- With the `ratelimit` module (it binds `RATE_POLICIES` of `http`), policy
  `abuse.ip-velocity`, `abuse.subnet-velocity` or `abuse.domain-velocity` replaces the hourly
  counter of its dimension. `score` takes from the policy (a peek with `record: false`), and the
  signal fires when the policy refuses. The subject is `{ ip }`, `{ subnet }` or `{ domain }`, so
  the policy sets `by: ['subnet']` or `by: ['domain']` for the last two. The `ipPerHour`,
  `subnetPerHour` and `domainPerHour` limits then do not apply to that dimension. `ctx.over` gives
  the policy answers to project signals.
- `RISK.use(defineRiskSignal({ id, weight, check }))` adds a signal or replaces the signal with the
  same id. `RISK.remove(id)` removes one. The id is snake case. The weight is 0 to 100.
- `defineMismatchSignal({ id, weight, left, right })` fires when two values are both known and
  differ, case-insensitive. Use it for the country of the phone number or of `Accept-Language`.
- A check that throws gives `abuse.risk.signal` with the signal id. An email without `@` gives
  `abuse.risk.input`.

## Disposable domains

`ts/src/services/disposable-domains.txt` is the public `disposable-email-domains` list (CC0), one
domain per line, sorted. `isDisposable(domain)` checks the bundled list. `DISPOSABLE` adds the
config: `disposable.file` replaces the list, `disposable.extra` adds domains, and
`disposable.allow` takes a domain and its subdomains off the list. A domain matches when it, or a
parent with two labels or more, is listed: `inbox.mailinator.com` matches `mailinator.com`.

```bash
lw abuse disposable update                                  # the public list into the bundled file
lw abuse disposable update --from https://lists.example/d.conf --out config/disposable.txt --min 500
```

The command downloads through `safeFetch` of `http`, so it refuses a private or loopback address.
`--from` must be `https`. It refuses a line that is not a domain (`abuse.disposable.invalid`) and a
list with fewer than `--min` domains (default 1000, `abuse.disposable.short`). It writes a header,
then each domain once, sorted. Exit codes: 0 written, 1 download or list error, 2 usage error.

## Captcha

`CAPTCHA.verify(token, ip)` checks a widget token with the default verifier.
`CAPTCHA.driver(name).verify(token, ip)` uses another one. The result is
`{ ok, reason?, codes?, hostname? }`. A verifier never throws for an answer of the provider.

| Reason | Meaning |
|---|---|
| `missing-token` | The token is empty. The verifier does not call the provider. |
| `invalid-token` | The provider does not know the token, or the token is longer than 2048 characters. |
| `expired-or-duplicate` | The token is too old or was verified before. A token passes once. |
| `hostname-mismatch`, `action-mismatch` | The token passed, but for another hostname or widget action. |
| `config` | The provider refused the secret or the site key. |
| `unavailable` | No answer, a timeout, a 5xx, or a body that is not JSON. Decide to fail open or closed. |

| Driver | API | Required | Optional |
|---|---|---|---|
| `turnstile` | Cloudflare Turnstile, `POST https://challenges.cloudflare.com/turnstile/v0/siteverify` | `secret` | `hostnames`, `action`, `endpoint`, `timeoutMs` (10000) |
| `hcaptcha` | hCaptcha, `POST https://api.hcaptcha.com/siteverify` | `secret` | `sitekey`, `hostnames`, `endpoint`, `timeoutMs` (10000) |
| `fake` | none | none | `passTokens` (`[]`), `spentTokens`, `singleUse` (`true`), `hostname` |

Both real drivers send `secret`, `response` and `remoteip` as a form. `remoteip` is left out when
`ip` is absent. `codes` holds the error codes of the provider. A result never holds the secret.
The `fake` driver passes no token by default, so a forgotten `fake` fails closed.

## Bot detection

`botGuard()` is a middleware for an `http` route group. It finds `BOT_DETECTOR` in the request
container, stores the verdict `{ bot, crawler, reasons }` in `ctx.vars` under `abuse.bot`
(`botVerdict(ctx)` reads it), and calls the next middleware. With `bot.action: 'block'`, a bot gets
403 with the body `{ "error": { "code": "abuse.bot", "message": "..." } }`.

- Strong reasons make `bot` true: `ua-missing`, `ua-automation` (curl, python-requests,
  Go-http-client, axios, HeadlessChrome, Puppeteer, Playwright and others).
- Weak reasons: `accept-missing`, and `accept-language-missing` for an agent that claims a browser.
  Two weak reasons make `bot` true.
- `ua-crawler` sets `crawler`. With `bot.allowCrawlers: true`, a crawler is never blocked.
- `BOT_DETECTOR.use((input, verdict) => newVerdict | undefined)` adds a hook. Hooks run in order
  after the heuristics. A hook can add reasons or change `bot`, for example from an IP reputation
  lookup.

## Retention

```ts
app.get(RETENTION).policy({ table: loginEvents, column: 'createdAt', days: 90 });
app.get(RETENTION).policy({ name: 'sessions.revoked', table: sessions, column: 'revokedAt', days: 30, where: isNotNull(sessions.revokedAt) });
app.get(RETENTION).policy({ name: 'exports', days: 7, prune: (cutoff) => exports.removeOlderThan(cutoff) });
```

- A table policy deletes the rows whose `column` is older than `days`, with `where` when set. Each
  statement deletes at most `retention.batch` rows (default 1,000), chosen by
  `(tableoid, ctid)`, so it also works on a partitioned table. The policy repeats until a batch is
  not full. A run stops between batches when the job signal aborts.
- A prune policy calls its own `prune(cutoff)`.
- The name defaults to the physical table name. A second policy with the same name throws
  `abuse.retention.duplicate`. `retention.days.<name>` replaces the days of a policy.
- `days` is an integer of 1 or more, or a function that gives one, for example from dynamic config.
  Each run and `policies()` call the function. Registration calls it once for a check. A bad value
  during a run fails that policy with `abuse.retention.days` and deletes nothing.
- `abuseProvider` schedules job `abuse.retention` on `retention.cron` (default `17 3 * * *`, 03:17
  UTC) through `schedule()` of `queue`. The job takes leader lock `abuse.retention`
  (`pg_try_advisory_lock(7321002, hashtext('abuse.retention'))`). When another process holds it,
  the job logs `abuse.retention.skipped` and does nothing.
- A failed policy does not stop the others. The run then throws `abuse.retention.failed` with the
  names, and the queue retries the job.
- When the `audit` package is installed and `AUDIT` is bound, boot adds the prune policy
  `audit.log` with `AUDIT.prune` and `retention.audit.days` (default 365). `audit` is an optional
  peer dependency, loaded with a dynamic import.

Register the policies in a provider `boot()` that runs in the worker process too, so the job sees
them.

## Config keys

Section `abuse`:

| Key | Default | Meaning |
|---|---|---|
| `cache` | default driver | The cache driver of the velocity counters. An unknown name fails boot with key `abuse.cache`. |
| `risk.thresholds.allow`, `.review`, `.block` | 0, 30, 70 | The score at which each decision starts. `allow` is 0. `review` must not be over `block`. Set `block` to 101 to never block. |
| `risk.weights.<id>` | none | Replaces the weight of a signal. 0 turns the signal off. |
| `risk.ipPerHour`, `risk.subnetPerHour`, `risk.domainPerHour` | 3, 10, 20 | The sign-ups per hour before the velocity signals fire. |
| `risk.commonDomains` | `gmail.com`, `outlook.com` and 15 more | The domains that `domain_velocity` skips. |
| `disposable.file` | the bundled list | A list file that replaces the bundled list. |
| `disposable.extra`, `disposable.allow` | `[]`, `[]` | Domains to add, and domains (with their subdomains) to take off. |
| `disposable.downloadTimeoutMs` | 60000 | The deadline in milliseconds of the list download of `lw abuse disposable update`. |
| `captcha.default` | `fake` | The verifier of `CAPTCHA.verify`. |
| `captcha.drivers.<name>` | `{}` | The config of each verifier. Boot builds each one. |
| `bot.action` | `tag` | `tag` or `block`. |
| `bot.allowCrawlers` | `true` | A crawler is tagged, never blocked. |
| `bot.allow` | `[]` | Regular expressions (case-insensitive) of user agents that are never bots. |
| `retention.enabled` | `true` | Schedules `abuse.retention`. |
| `retention.cron` | `17 3 * * *` | The cron of the job, in UTC. A bad cron fails boot with key `abuse.retention.cron`. |
| `retention.batch` | `1000` | The rows of one delete statement. |
| `retention.days.<name>` | none | Replaces the days of a policy. |
| `retention.audit.enabled`, `retention.audit.days` | `true`, `365` | The `audit.log` policy. |

A missing driver key fails `app.boot()` with `BootError` that names it, for example
`abuse.captcha.drivers.turnstile.secret`, and the env file.

## Example

```ts
import { abuseProvider, botGuard, CAPTCHA, RETENTION, RISK } from '@launchwrighthq/abuse';
import { cacheProvider } from '@launchwrighthq/cache';
import { dbProvider } from '@launchwrighthq/db';
import { HttpError, httpProvider, routes } from '@launchwrighthq/http';
import { createApp } from '@launchwrighthq/kernel';
import { queueProvider } from '@launchwrighthq/queue';

const app = createApp({
  providers: [dbProvider, cacheProvider, queueProvider, httpProvider, abuseProvider],
  config: {
    db: { url: 'postgresql://lw:lw@127.0.0.1:5432/app' },
    abuse: {
      captcha: { default: 'turnstile', drivers: { turnstile: { secret: '...', hostnames: ['app.example.com'] } } },
      bot: { action: 'block' },
    },
  },
});
await app.boot();
app.get(RETENTION).policy({ table: signupAttempts, column: 'createdAt', days: 30 });

export const table = routes((r) =>
  r.group({ name: 'signup', middleware: [botGuard()] }, (g) =>
    g.post('/signup', async ({ ctx, input }) => {
      const { email, captchaToken } = input as { email: string; captchaToken: string };
      const captcha = await ctx.get(CAPTCHA).verify(captchaToken, ctx.ip);
      if (!captcha.ok) throw new HttpError(400, 'signup.captcha', `Captcha failed: ${captcha.reason}`);
      const risk = await ctx.get(RISK).score({ ip: ctx.ip ?? '', email, userAgent: ctx.req.headers.get('user-agent') ?? '' });
      if (risk.decision === 'block') throw new HttpError(403, 'signup.blocked', 'Sign-up is not possible');
      return { review: risk.decision === 'review' };
    }),
  ),
);
```

## Tests

```bash
pnpm --filter @launchwrighthq/abuse test        # PGlite, the fake cache, recorded HTTP fixtures
pnpm --filter @launchwrighthq/abuse typecheck
```

`fixtures/captcha/*.json` hold the siteverify answers of Turnstile and hCaptcha, as their API
documentation gives them, with the test secrets of each provider. The real verifiers run the
`captcha` contract suite against them and never open a socket.

## Links

- Reference: [abuse](../../docs/site/reference/modules/abuse.md).
- Guide: [Abuse Protection](../../docs/site/security/abuse-protection.md).
