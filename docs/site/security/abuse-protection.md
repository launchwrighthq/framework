---
title: Abuse Protection
sources:
  - modules/abuse/README.md
  - modules/abuse/env.toml
  - modules/abuse/ts/src/config.mts
  - modules/abuse/ts/src/index.mts
  - modules/abuse/ts/src/checks/index.mts
  - modules/abuse/ts/src/provider.mts
  - modules/abuse/ts/src/services/risk.mts
  - modules/abuse/ts/src/services/bots.mts
  - modules/abuse/ts/src/services/captcha.mts
  - modules/abuse/ts/src/services/siteverify.mts
  - modules/abuse/ts/src/services/disposable.mts
  - modules/abuse/ts/src/services/retention.mts
  - modules/abuse/ts/src/commands/abuse.command.mts
  - modules/abuse/ts/src/drivers/captcha/fake.mts
  - modules/abuse/ts/src/drivers/captcha/contract.mts
  - modules/abuse/ts/src/testing/index.mts
synced:
  commit: 616547c53
  hash: sha256:f6dcdeb2f8073e63ec613aa09f27a1e5eea52a7d63b47e09f4a28f90713aad94
---

# Abuse Protection

- [Introduction](#introduction)
- [Bot Detection](#bot-detection)
- [Captcha](#captcha)
  - [Choosing a Verifier](#choosing-a-verifier)
  - [Verifying a Token](#verifying-a-token)
  - [Results](#results)
- [Sign-Up Risk Score](#sign-up-risk-score)
  - [Scoring a Sign-Up](#scoring-a-sign-up)
  - [Signals](#signals)
  - [Thresholds and Weights](#thresholds-and-weights)
  - [Custom Signals](#custom-signals)
- [Disposable Email Domains](#disposable-email-domains)
- [Retention](#retention)
- [A Protected Sign-Up Route](#a-protected-sign-up-route)
- [Checks Without the Framework](#checks-without-the-framework)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `abuse` module protects the open doors of a project, such as the sign-up form. It gives a
bot detector for `http` routes and captcha verifiers. It also gives a sign-up risk score with
pluggable signals, a disposable email domain list, and retention jobs that delete old data. The module is TypeScript
only.

This page protects the `podcasts` sign-up. A visitor posts an email and a captcha token. The route
turns away bots, checks the captcha, scores the sign-up and then lets
[Authentication](authentication.md) send the magic link.

```bash
lw add abuse
```

`abuseProvider` needs the `db`, `cache` and `queue` providers. The `http` provider is needed only
for `botGuard`. `lw add abuse` installs those packages, which are optional peers of the npm
package. The env keys of the captcha verifiers are `TURNSTILE_SECRET_KEY` and
`HCAPTCHA_SECRET`. Both are secret and go to the `api` app.

## Bot Detection {#bot-detection}

`botGuard()` is a middleware for an `http` route group. It reads the request headers, stores the
verdict `{ bot, crawler, reasons }` in `ctx.vars` under `abuse.bot` (`botVerdict(ctx)` reads it) and
calls the next middleware. With `bot.action: 'block'`, a bot gets 403 with the code `abuse.bot`.

| Reason | Meaning |
|---|---|
| `ua-missing`, `ua-automation` | Strong. The user agent is empty or names curl, python-requests, Go-http-client, axios, HeadlessChrome, Puppeteer, Playwright and others. `bot` is true. |
| `accept-missing`, `accept-language-missing` | Weak. Two weak reasons make `bot` true. |
| `ua-crawler` | Sets `crawler`. With `bot.allowCrawlers: true`, a crawler is never blocked. |

`bot.allow` lists regular expressions of user agents that are never bots. A hook adds a rule, for
example an IP reputation lookup: `BOT_DETECTOR.use((input, verdict) => newVerdict | undefined)`.

```ts
abuse: { bot: { action: 'block', allow: ['^PodcastIndex/'] } },
```

## Captcha {#captcha}

### Choosing a Verifier {#choosing-a-verifier}

`captcha.default` names the verifier of `CAPTCHA.verify`, and `captcha.drivers.<name>` holds the
settings of each. Boot builds each listed driver. A missing key stops the boot with a key such as
`abuse.captcha.drivers.turnstile.secret`.

| Driver | Provider | Settings |
|---|---|---|
| `turnstile` | Cloudflare Turnstile | `secret` (required), `hostnames`, `action`, `endpoint`, `timeoutMs` (10000) |
| `hcaptcha` | hCaptcha | `secret` (required), `sitekey`, `hostnames`, `endpoint`, `timeoutMs` (10000) |
| `fake` | none | `passTokens` (`[]`), `spentTokens`, `singleUse` (`true`), `hostname` |

```ts
abuse: {
  captcha: {
    default: 'turnstile',
    drivers: { turnstile: { secret: process.env['TURNSTILE_SECRET_KEY'], hostnames: ['podcasts.example.com'] } },
  },
},
```

The default is `fake`, and it passes no token. A `fake` driver left in production therefore refuses
every sign-up. See the [captcha driver page](../reference/drivers/abuse-captcha.md).

### Verifying a Token {#verifying-a-token}

`CAPTCHA.verify(token, ip)` checks a widget token with the default verifier.
`CAPTCHA.driver(name).verify(token, ip)` uses another one. A verifier never throws for an answer of
the provider and never puts the secret in a result.

```ts
const captcha = await ctx.get(CAPTCHA).verify(captchaToken, ctx.ip);
if (!captcha.ok) throw new HttpError(400, 'signup.captcha', `Captcha failed: ${captcha.reason}`);
```

### Results {#results}

The result is `{ ok, reason?, codes?, hostname? }`.

| Reason | Meaning |
|---|---|
| `missing-token` | The token is empty. The verifier does not call the provider. |
| `invalid-token` | The provider does not know the token, or the token has more than 2048 characters. |
| `expired-or-duplicate` | The token is too old or was verified before. A token passes once. |
| `hostname-mismatch`, `action-mismatch` | The token passed, but for another hostname or widget action. |
| `config` | The provider refused the secret or the site key. |
| `unavailable` | No answer, a timeout, a 5xx, or a body that is not JSON. You decide to fail open or closed. |

## Sign-Up Risk Score {#sign-up-risk-score}

### Scoring a Sign-Up {#scoring-a-sign-up}

```ts
const risk = await ctx.get(RISK).score({ ip: ctx.ip ?? '', email, userAgent });
```

`score` runs each signal in order. A check gives `true` (all of its weight), `false` (nothing) or a
number from 0 to 1 (that part of the weight). The score is the sum, capped at 100. The result holds
`score`, `reasons` (the ids of the signals that gave points), `decision` and `points`. A sign-up
from a disposable address and a Tor exit gives
`{ score: 70, reasons: ['disposable_email', 'tor_exit'], decision: 'block' }`.

### Signals {#signals}

| Signal | Weight | Fires when |
|---|---|---|
| `disposable_email` | 50 | The email domain, or a parent domain, is on the disposable list. |
| `ip_velocity` | 30 | Sign-ups from this address in the current hour pass `ipPerHour`. |
| `subnet_velocity` | 20 | Sign-ups from this `/24` (IPv6: `/64`) pass `subnetPerHour`. |
| `domain_velocity` | 20 | Sign-ups with this email domain pass `domainPerHour`. The `commonDomains` never count. |
| `user_agent_missing` | 25 | The user agent is empty. |
| `user_agent_bot` | 40 | The user agent names an HTTP library or a headless browser. |
| `tor_exit` | 20 | `country` is `T1`, the Cloudflare code for Tor. |
| `country_mismatch` | 15 | `country` and `signals.claimedCountry` are both set and differ. |
| `email_digits` | 10 | The local part ends in 3 digits or more. |

Each `score` call counts the sign-up in one-hour windows in the `cache` module. `score(input, { record:
false })` reads the counts and adds none. A cache outage gives no counts, so the velocity signals do
not fire. With the `ratelimit` module, a policy named `abuse.ip-velocity`, `abuse.subnet-velocity`
or `abuse.domain-velocity` replaces the hourly counter of its dimension.

### Thresholds and Weights {#thresholds-and-weights}

| Key | Default | Meaning |
|---|---|---|
| `risk.thresholds.review`, `risk.thresholds.block` | 30, 70 | The score where each decision starts. `allow` is 0. `review` must not be over `block`. `block: 101` never blocks. |
| `risk.weights.<id>` | none | Replaces the weight of a signal. `0` turns it off. |
| `risk.ipPerHour`, `risk.subnetPerHour`, `risk.domainPerHour` | 3, 10, 20 | Sign-ups per hour before the velocity signals fire. |
| `risk.commonDomains` | `gmail.com`, `outlook.com` and 15 more | The domains that `domain_velocity` skips. |
| `cache` | default driver | The cache driver of the counters. |

### Custom Signals {#custom-signals}

`RISK.use(defineRiskSignal({ id, weight, check }))` adds a signal or replaces the signal with the same
id. The id is snake case and the weight is 0 to 100. `RISK.remove(id)` removes one.
`defineMismatchSignal({ id, weight, left, right })` fires when `left(ctx)` and `right(ctx)` are both known and differ.
A check that throws gives `abuse.risk.signal` with the id. An email without `@` gives
`abuse.risk.input`.

```ts
app.get(RISK).use(
  defineMismatchSignal({
    id: 'phone_country_mismatch',
    weight: 15,
    left: (ctx) => ctx.input.country,
    right: (ctx) => String(ctx.input.signals?.['phoneCountry'] ?? ''),
  }),
);
```

## Disposable Email Domains {#disposable-email-domains}

The module ships the public `disposable-email-domains` list. `isDisposable(domain)` checks it. A
domain matches when it, or a parent with two labels or more, is listed: `inbox.mailinator.com` matches
`mailinator.com`. `DISPOSABLE` adds your config:

```ts
abuse: { disposable: { extra: ['burner.example'], allow: ['newsletter.example.org'] } },
```

`disposable.file` replaces the list, `disposable.extra` adds domains, and `disposable.allow` takes a
domain and its subdomains off. `lw abuse disposable update` downloads a fresh list through
`safeFetch`, which refuses private and loopback addresses:

```bash
lw abuse disposable update
lw abuse disposable update --from https://lists.example/d.conf --out config/disposable.txt --min 500
```

The download stops after `disposable.downloadTimeoutMs` (default 60000 ms). `--from` must be
`https`. A line that is not a domain gives `abuse.disposable.invalid`. A list with
fewer than `--min` domains (default 1000) gives `abuse.disposable.short`. The exit codes are 0 for
written, 1 for a download or list error and 2 for a usage error.

## Retention {#retention}

`RETENTION` deletes old rows on a schedule. A table policy deletes the rows whose column is older
than `days`. A prune policy calls its own function.

```ts
app.get(RETENTION).policy({ table: signupAttempts, column: 'createdAt', days: 30 });
app.get(RETENTION).policy({ name: 'exports', days: 7, prune: (cutoff) => exports.removeOlderThan(cutoff) });
```

`days` can be a function, for example one that reads [dynamic config](../digging-deeper/dynamic-config.md).
Each run calls it, so a new value applies without a deploy. A value that is no integer of 1 or more
fails that policy and deletes nothing. `retention.days.<name>` wins over both forms.

| Key | Default | Meaning |
|---|---|---|
| `retention.enabled` | `true` | Schedules the job `abuse.retention`. |
| `retention.cron` | `17 3 * * *` | The cron of the job, in UTC. |
| `retention.batch` | `1000` | The rows of one delete statement. |
| `retention.days.<name>` | none | Replaces the days of a policy. |
| `retention.audit.days` | `365` | The days of the `audit.log` policy, which prunes the [audit log](audit-log.md). |

The job takes the leader lock `abuse.retention`. When another process holds it, the job logs
`abuse.retention.skipped` and does nothing, so each run happens once. A failed policy does not stop
the others. The run then throws `abuse.retention.failed` with the names, and the queue retries.
Register the policies in a provider `boot()` that also runs in the worker process.

## A Protected Sign-Up Route {#a-protected-sign-up-route}

```ts
import { botGuard, CAPTCHA, RISK } from '@launchwrighthq/abuse';
import { HttpError, routes } from '@launchwrighthq/http';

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

A `review` decision lets the sign-up go on and marks it for a person to check.

## Checks Without the Framework {#checks-without-the-framework}

The `podcasts` newsletter form runs on a small server of its own, without the kernel app. It
imports `@launchwrighthq/abuse/checks`. That entry gives the risk score, the disposable list and the
captcha drivers. It loads no file of `db`, `cache`, `queue` or `http`, so an npm install of the
package brings only the kernel and `drizzle-orm`.

```ts
import { abuseConfig, DisposableDomains, RiskService, TurnstileVerifier } from '@launchwrighthq/abuse/checks';

const { risk } = abuseConfig.parse({});
const scores = new RiskService({ disposable: new DisposableDomains(), cache: counters }, risk);
const captcha = new TurnstileVerifier({ secret: turnstileSecret, hostnames: ['podcasts.example.com'] });
```

`counters` is any object with `incr(key, by, ttlMs)` and `get(key)`, for example a table of the
server. Without it, the velocity signals do not fire. The other signals, the thresholds and
`defineRiskSignal` work as in a framework project.

## Testing {#testing}

Use the `fake` captcha driver in tests. It calls no provider. `FakeCaptchaVerifier` keeps each call in
`calls`, and `down = true` makes it answer `unavailable`. This test checks the single-use rule of a
token and the disposable list:

```ts
import { FakeCaptchaVerifier, isDisposable } from '@launchwrighthq/abuse';
import { describe, expect, it } from 'vitest';

describe('sign-up protection', () => {
  it('passes a captcha token once', async () => {
    const captcha = new FakeCaptchaVerifier({ passTokens: ['good-token'] });
    expect(await captcha.verify('good-token', '203.0.113.7')).toMatchObject({ ok: true });
    expect(await captcha.verify('good-token', '203.0.113.7')).toMatchObject({ ok: false, reason: 'expired-or-duplicate' });
  });

  it('finds a subdomain of a disposable domain', () => {
    expect(isDisposable('inbox.mailinator.com')).toBe(true);
    expect(isDisposable('podcasts.example.com')).toBe(false);
  });
});
```

Run `captchaContract` from `@launchwrighthq/abuse/testing` on your own verifier. A real verifier runs it
against recorded HTTP exchanges and never opens a socket.

## Reference {#reference}

- [Module abuse](../reference/modules/abuse.md): config keys, env keys and exports.
- [Driver kind captcha](../reference/drivers/abuse-captcha.md).
- [Authentication](authentication.md): the sign-in routes that this page protects.
- [Audit Log](audit-log.md): the log that the retention job prunes.
- [Rate Limiting](../basics/rate-limiting.md): named policies for the velocity counters.
