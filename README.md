# Launchwright

Launchwright is one framework for AI products. The application and client side is TypeScript.
The AI and GPU side is Python. Both sides read the same contracts. A project picks the modules it
needs, and writes only its product code.

[Documentation](https://launchwrighthq.github.io/framework/) |
[Installation](https://launchwrighthq.github.io/framework/getting-started/installation) |
[Components](https://launchwrighthq.github.io/framework/components/) |
[Examples](https://launchwrighthq.github.io/framework/examples/) |
[Release notes](CHANGELOG.md) |
[Latest release](https://github.com/launchwrighthq/framework/releases/latest)

## Example

```bash
lw new podcasts --modules http,queue,cache,dev,ci,harness
cd podcasts
lw dev services up
lw check
```

`lw new` writes the project, installs its packages and adds each module that a picked module
requires. `lw dev services up` starts Postgres, Redis and RabbitMQ in Docker. `lw check` checks
the project files and the config. The
[installation guide](https://launchwrighthq.github.io/framework/getting-started/installation)
continues to an API that answers on `127.0.0.1:3000`.

## Install

The npm packages are public on npmjs.com, as `@launchwrighthq/*`. npm installs them with no
token:

```bash
npm install --global @launchwrighthq/cli
lw --version
```

The Python wheels are assets of each [GitHub release](https://github.com/launchwrighthq/framework/releases).

Requirements:

- Node.js 22.22 or newer, with npm.
- Python 3.12 or newer, with uv, for the Python side.
- Docker with Compose, for the local services.
- git.

The packages ship TypeScript source, so the compiler of the project checks it. The gate step
`consumer-types` installs each package alone in a project and runs `tsc` on its root export, with
these settings:

| Setting | Value |
|---|---|
| `@types/node` | Supported from `22.19` to major 26. The type check of the framework runs on `^22.19.0`, and the step runs on `^26.0.0`. |
| TypeScript | `~6.0.3` |
| Compiler flags | `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `allowImportingTsExtensions`, `skipLibCheck`, with `module` and `moduleResolution` `NodeNext` and `target` `ES2023` |
| Optional peers | Not installed |

A project can leave `noUncheckedIndexedAccess` off. It must keep
`allowImportingTsExtensions`, because the source imports `.mts` files.

## Modules

A module gives one capability, such as a queue, a cache or an LLM client. Each module has
drivers for its providers, and a fake driver that the tests use. The table comes from the
manifest of each module.

<!-- lw-docs:modules:start -->
| Module | Role | What it gives | Docs |
|---|---|---|---|
| [abtests](modules/abtests/) | ts | A/B tests: tests in code, the split in config, a server pick with a signed proof, exposures and actions of users and visitors, Wilson and Newcombe results, Solid and React hooks, console pages | [docs](https://launchwrighthq.github.io/framework/reference/modules/abtests) |
| [abuse](modules/abuse/) | ts | Sign-up risk score with pluggable signals, disposable email domains, CaptchaVerifier drivers (Turnstile, hCaptcha), bot detection middleware, data retention jobs | [docs](https://launchwrighthq.github.io/framework/reference/modules/abuse) |
| [ai-media](modules/ai-media/) | py | Media and model drivers for Python workers: ffmpeg, speech to text, text to speech, image, image edit, video, talking video, content guard, likeness and served vLLM engines | [docs](https://launchwrighthq.github.io/framework/reference/modules/ai-media) |
| [analytics](modules/analytics/) | ts | Tracked events, event series from an event rollup of the stats module, realtime counters and presence on the cache, AdPixel drivers (Meta CAPI, GA4 Measurement Protocol, TikTok Events API), the account fold hook, browser GA4 with a consent store and ad pixel loaders | [docs](https://launchwrighthq.github.io/framework/reference/modules/analytics) |
| [api](modules/api/) | ts | API catalogue from route tables: endpoint(), OpenAPI and Markdown docs per version, llms.txt, versioning, API keys, idempotency keys, per-caller rate buckets, an MCP server with OAuth 2.1 and a typed client | [docs](https://launchwrighthq.github.io/framework/reference/modules/api) |
| [approvals](modules/approvals/) | ts | Approval queue: a kind registry, tenant-scoped requests, one guarded state transition, apply on approve in the same transaction | [docs](https://launchwrighthq.github.io/framework/reference/modules/approvals) |
| [assets](modules/assets/) | ts | Shared project data outside git: named sets of folders that lw assets moves to and from a store, as a mirror or locked by sha256 in assets.lock | [docs](https://launchwrighthq.github.io/framework/reference/modules/assets) |
| [audience](modules/audience/) | ts | Where users come from, on which devices, how to reach them and in which language: one acquisition record per user from ordered source rules, active days, devices by surface and OS, notification reach, languages, search console keywords and pages, cached console endpoints and snapshots | [docs](https://launchwrighthq.github.io/framework/reference/modules/audience) |
| [audit](modules/audit/) | shared | Append-only audit log: one row per mutation with the actor, the impersonator, the channel and the changed keys of before and after | [docs](https://launchwrighthq.github.io/framework/reference/modules/audit) |
| [auth](modules/auth/) | ts | One account across devices: identities, visitors, devices, sessions with place, time zone and end reason, link tokens and handoff, the account ledger with fold hooks, auth events, AuthMethod drivers (magic-link, email-otp, password, telegram-initdata, telegram-oidc, google, apple, device), a second-factor seam with TOTP, recovery codes, trusted browsers and step-up, password reset, invites, impersonation with banner and audit of the real actor | [docs](https://launchwrighthq.github.io/framework/reference/modules/auth) |
| [brand](modules/brand/) | ts | Brand masters per tenant, the brand.json schema and loader, a deterministic build of every derived asset, the lw brand commands and the lw-brand skill | [docs](https://launchwrighthq.github.io/framework/reference/modules/brand) |
| [broadcasts](modules/broadcasts/) | ts | Campaigns: one message to an audience on any notify channel, with criteria and a live count, words per locale, templates, a schedule, stop and resume after a restart, an optional A/B test per campaign, stats per campaign and group, console pages and API routes with scopes | [docs](https://launchwrighthq.github.io/framework/reference/modules/broadcasts) |
| [build](modules/build/) | ts | Vite presets per app type, generated SSR entries, lw build, the dev SSR server, HTML minifier, document budgets, browser floor, hidden source maps and the example pipeline (lw example) | [docs](https://launchwrighthq.github.io/framework/reference/modules/build) |
| [cache](modules/cache/) | shared | Cache drivers (redis, memory, database, none, fake), wrap with single flight, a miss on an outage, a sweeper of expired rows | [docs](https://launchwrighthq.github.io/framework/reference/modules/cache) |
| [ci](modules/ci/) | ts | Workflow stubs with a runner choice, the local Actions runner, registry retention, and the verify gate with time budgets that runs lw test on a test target | [docs](https://launchwrighthq.github.io/framework/reference/modules/ci) |
| [client](modules/client/) | ts | UI-free client core, Platform seam, Solid and React SSR adapters, Telegram Mini App and PWA helpers, release signal | [docs](https://launchwrighthq.github.io/framework/reference/modules/client) |
| [config](modules/config/) | shared | Dynamic config: zod registry, feature flags with a stable rollout, typed accessors, config.changed outbox events, override rows with actor and reason, audit with an onWrite hook, refresh with LISTEN/NOTIFY, scopes (global, environment, tenant, machine), secret keys, public keys with an ETag route, console descriptor, legacy row import, CLI | [docs](https://launchwrighthq.github.io/framework/reference/modules/config) |
| [console](modules/console/) | ts | React operator console: shell, sidebar and routes from page meta and permissions, kit (DataGrid, zod forms, toasts, guards, data hooks), generic pages, tenant console with a bundle guard | [docs](https://launchwrighthq.github.io/framework/reference/modules/console) |
| [db](modules/db/) | shared | Drizzle client (pg, pglite), table(), col, extend(), tenant scope, merged schema, migrations with a lock, generated SQLAlchemy tables | [docs](https://launchwrighthq.github.io/framework/reference/modules/db) |
| [deploy](modules/deploy/) | ts | Deploy targets (compose over SSH, AWS, DigitalOcean droplets and App Platform), server providers, a rollout with a digest check and a health gate, tenant folders and an autoscaler with a spend cap | [docs](https://launchwrighthq.github.io/framework/reference/modules/deploy) |
| [dev](modules/dev/) | ts | lw dev supervisor, local services through Compose, machine-wide port registry, env slices per surface, pending-migration gate, tunnels, git config on start, WSL polling detection, sleep lock while renting | [docs](https://launchwrighthq.github.io/framework/reference/modules/dev) |
| [edge](modules/edge/) | ts | Edge capability drivers for Cloudflare, Fastly and Bunny, desired state with plan and apply, and the edge app for each compute target | [docs](https://launchwrighthq.github.io/framework/reference/modules/edge) |
| [env](modules/env/) | shared | env.toml registry with key families, env templates per environment, the L1 to L7 layout check, env slices per app, and env file questions that never print a value | [docs](https://launchwrighthq.github.io/framework/reference/modules/env) |
| [gpu](modules/gpu/) | py | GPU fleet: providers (runpod, runpod-serverless, vast, local-docker, fake), broker, host agent, placement, budget, watchdog, cost | [docs](https://launchwrighthq.github.io/framework/reference/modules/gpu) |
| [gpu-image](modules/gpu-image/) | py | GPU images: base recipes, family venvs, content-hash tags, image guard, auto pull with a disk floor, quick update by code overlay | [docs](https://launchwrighthq.github.io/framework/reference/modules/gpu-image) |
| [harness](modules/harness/) | ts | Agent harness consumer: writes .agents/harness.toml from the Launchwright config and installs the agent-harness package with the harness manifests of the installed modules | [docs](https://launchwrighthq.github.io/framework/reference/modules/harness) |
| [http](modules/http/) | shared | Route groups, middleware, the Hono app with a request scope, runtime entries, safeFetch and rate limits | [docs](https://launchwrighthq.github.io/framework/reference/modules/http) |
| [i18n](modules/i18n/) | shared | ICU messages in lazy namespaces, the locale registry, the locale segment rule, the request locale resolver, translation drift hashes and the LLM translation job | [docs](https://launchwrighthq.github.io/framework/reference/modules/i18n) |
| [kernel](modules/kernel/) | shared | Container, providers, managers, drivers, config, events, logger, health checks | [docs](https://launchwrighthq.github.io/framework/reference/modules/kernel) |
| [lab](modules/lab/) | ts | Offline experiments in lab/: one Lab app with ui, data, model and review views, answers, runs, shots, lw lab | [docs](https://launchwrighthq.github.io/framework/reference/modules/lab) |
| [llm](modules/llm/) | shared | LLM chat drivers, profiles, task routing with failover, the usage ledger, prices, prompt files, a concurrency cap, a probe and console endpoints for calls, prices and prompts | [docs](https://launchwrighthq.github.io/framework/reference/modules/llm) |
| [lora](modules/lora/) | py | LoRA catalog with system and per-tenant rows and review status, trainer drivers (ai-toolkit, musubi-tuner), loaders for diffusers and ComfyUI | [docs](https://launchwrighthq.github.io/framework/reference/modules/lora) |
| [mail](modules/mail/) | ts | Mail transports (mailgun, resend, rapidmail, smtp, log), MJML templates per theme with ICU messages and versioned overrides, an outbox, a suppression list, normalized webhook events | [docs](https://launchwrighthq.github.io/framework/reference/modules/mail) |
| [modals](modules/modals/) | ts | The modal arbiter: one slot for unsolicited modals with moments, a gate, ranks and instant and blocking asks; show records in modals_events through POST /v1/modals/events, the same events to analytics, the account fold hook, and the console modals pages | [docs](https://launchwrighthq.github.io/framework/reference/modules/modals) |
| [monitoring](modules/monitoring/) | ts | The deployable observability stack: VictoriaMetrics, vmalert, Alertmanager, VictoriaLogs and GlitchTip, rendered as compose and config files | [docs](https://launchwrighthq.github.io/framework/reference/modules/monitoring) |
| [notify](modules/notify/) | ts | Notification catalog, channel drivers (telegram, email, webpush, expo, sms, slack, discord, in-app, log), preferences, quiet windows, digests, dedupe, delivery through the outbox and the queue | [docs](https://launchwrighthq.github.io/framework/reference/modules/notify) |
| [observe](modules/observe/) | shared | Log, metrics and error tracker drivers, a log budget, redaction of secret keys, a value scrubber, browser error reporting, a vitals line and log and error tracker commands | [docs](https://launchwrighthq.github.io/framework/reference/modules/observe) |
| [ops](modules/ops/) | ts | Supplier balance and health probes, a cost report with a basis per number, an alert relay, and a Telegram status app | [docs](https://launchwrighthq.github.io/framework/reference/modules/ops) |
| [partners](modules/partners/) | ts | Partners: the partner organisation with members who hold leaves, the partner console with one-time sign-in links and Log in as, twin routes for the operator, partner links, facts and goals, terms, an append-only ledger and payouts through the approvals queue, the dashboard, the operator pages and the bot commands, integrations with signed postbacks, pixel drivers, deliveries and tags, link domains through the domains driver, landings with placements, variants and the AI builder, campaigns with dated spend in USD and the spend import, custom bots on leased managed bots with bot links, partner broadcasts through the approvals queue, and the partner API with keys, OAuth and MCP | [docs](https://launchwrighthq.github.io/framework/reference/modules/partners) |
| [payment-relay](modules/payment-relay/) | ts | Storefront products, signed checkout, merchant routing and payment delivery for Whop and Stripe | [docs](https://launchwrighthq.github.io/framework/reference/modules/payment-relay) |
| [payments](modules/payments/) | ts | Payment drivers (stripe, whop, relay, telegram-stars, app-store, google-play, fake), orders, payments and entitlements with one guarded transition, raw-body webhooks, idempotent settlement, reconcile poller, outbox events | [docs](https://launchwrighthq.github.io/framework/reference/modules/payments) |
| [perf](modules/perf/) | ts | Page speed of a production build: Lighthouse runs with the median of N, budgets, a noise-aware compare and a fix hint per finding | [docs](https://launchwrighthq.github.io/framework/reference/modules/perf) |
| [proxy](modules/proxy/) | shared | Proxy profiles (webshare, dataimpulse, iproyal, mobile) and task chains, one exit pool with assignments and bans per task, a sync per profile, probes with fault scope and a circuit breaker per profile | [docs](https://launchwrighthq.github.io/framework/reference/modules/proxy) |
| [qa](modules/qa/) | ts | The adapter of the public QA library launchwrighthq/qa: binds it to the kernel config, db and tunnel, mounts the /__qa routes and runs lw qa | [docs](https://launchwrighthq.github.io/framework/reference/modules/qa) |
| [queue](modules/queue/) | shared | Queue drivers (postgres, bullmq, rabbitmq, sqs, fake), jobs with lease, heartbeat, retry and dead letter, scheduler, leader lock, outbox, inbound dedupe | [docs](https://launchwrighthq.github.io/framework/reference/modules/queue) |
| [ratelimit](modules/ratelimit/) | shared | Named rate limit policies (fixed window, sliding window, token bucket) on a RateStore driver (memory, redis, database, cache, fake), an http middleware with 429 and Retry-After, lw ratelimit status and a console endpoint | [docs](https://launchwrighthq.github.io/framework/reference/modules/ratelimit) |
| [rbac](modules/rbac/) | shared | Open permission registry, generated permission types, many roles per user, tenant-scoped roles, grant only what you hold | [docs](https://launchwrighthq.github.io/framework/reference/modules/rbac) |
| [referrals](modules/referrals/) | ts | Referrals: one permanent link per user, capture from web and Telegram arrivals, one claim per invitee in the transaction that creates it, fraud signals, qualifiers and a sweep, a referral network with the depth that the project sets, and rewards in kinds that the product registers | [docs](https://launchwrighthq.github.io/framework/reference/modules/referrals) |
| [release](modules/release/) | ts | The product version: the VERSION file and its copies, the release id and stamp of a build, the changelog, lw version and lw release | [docs](https://launchwrighthq.github.io/framework/reference/modules/release) |
| [renderer](modules/renderer/) | ts | Image templates with a schema, satori, resvg, sharp and ffmpeg engines, a font registry with an ink check, a content hash cache in storage, HTTP and queue delivery | [docs](https://launchwrighthq.github.io/framework/reference/modules/renderer) |
| [secrets](modules/secrets/) | shared | Secret store drivers (TS and a Python read side; a GitHub Actions write store in TS), the sealed box for field encryption with derived secrets, readers for foreign sealed layouts with lw secrets reseal, and value redaction | [docs](https://launchwrighthq.github.io/framework/reference/modules/secrets) |
| [seo](modules/seo/) | ts | Canonical and hreflang links from the route table, a sitemap index and one sitemap per locale, JSON-LD helpers, robots.txt per tenant and a crawler page hook | [docs](https://launchwrighthq.github.io/framework/reference/modules/seo) |
| [stats](modules/stats/) | ts | Hourly and daily rollups of any table, declared or by hand, with late writes caught by triggers, distinct people per day, stored snapshots and a storage driver kind | [docs](https://launchwrighthq.github.io/framework/reference/modules/stats) |
| [storage](modules/storage/) | shared | Object storage drivers (local, s3, bunny), presigned URLs and key templates with generations | [docs](https://launchwrighthq.github.io/framework/reference/modules/storage) |
| [telegram](modules/telegram/) | ts | Telegram bot engine, command menus, bot registry, the shared send rate and blocked set, Mini App initData check, Stars, MTProto user client | [docs](https://launchwrighthq.github.io/framework/reference/modules/telegram) |
| [tenancy](modules/tenancy/) | ts | Tenants, tenant resolution per request, brand.json per tenant, custom domains with DNS TXT verification, per-tenant key prefixes | [docs](https://launchwrighthq.github.io/framework/reference/modules/tenancy) |
| [testing](modules/testing/) | shared | Vitest and Playwright presets, isolation guards, fake clock, recorded HTTP, worker count, golden files and run record types | [docs](https://launchwrighthq.github.io/framework/reference/modules/testing) |
| [tunnel](modules/tunnel/) | ts | Tunnels to a local port: cloudflared, ngrok and tailscale drivers | [docs](https://launchwrighthq.github.io/framework/reference/modules/tunnel) |
| [ui](modules/ui/) | ts | Seed colour token pipeline, theme plugin API, and Solid and React kits on one token set; lw theme brand calls the brand module | [docs](https://launchwrighthq.github.io/framework/reference/modules/ui) |
| [userbots](modules/userbots/) | ts | Telegram accounts of a company that read public data: sign-in by phone, sealed sessions, a daily limit and a gap per account, one account per call under a lease, username lookup, console endpoints | [docs](https://launchwrighthq.github.io/framework/reference/modules/userbots) |
| [webhooks](modules/webhooks/) | ts | Outbound webhooks with HMAC signatures, SSRF guard, Retry-After, delivery log and resend; inbound raw-body verification and receipt dedupe | [docs](https://launchwrighthq.github.io/framework/reference/modules/webhooks) |
| [weights](modules/weights/) | py | weights.lock with a sha256 per file, a digest-addressed cache, broker-signed URL fetch with a storage mirror | [docs](https://launchwrighthq.github.io/framework/reference/modules/weights) |
<!-- lw-docs:modules:end -->

## Repository Layout

| Path | Holds |
|---|---|
| `modules/<name>/` | One module: `module.toml`, `ts/`, `py/`, `stubs/`, `tests/`. |
| `contracts/` | The schemas that TypeScript and Python both read. |
| `cli/` | The `lw` CLI. |
| `themes/` | The UI themes. `default` ships with the framework. |
| `skeleton/` | The base project of `lw new`. |
| `playground/` | One project with every module. It is the integration gate. |
| `docs/site/` | The docs site. `pnpm lw-docs dev` serves it on this machine. |
| `docs/upgrading/` | The upgrade note of each breaking release. |

## Contributing and Security

[AGENTS.md](AGENTS.md) holds the work rules and the gate of this repository. Report a
vulnerability as [SECURITY.md](SECURITY.md) describes, never in a public issue.

## License

MIT. See [LICENSE](LICENSE).
