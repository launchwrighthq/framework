# audience

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/audience` is an optional module. It tells the operator where users come from, on
which devices, how to reach them and in which language. It writes one acquisition record per
user, counts active days, and serves the console endpoints of the Audience page.

| Part | Exports |
|---|---|
| Classifier | `classifySource`, `SourceInput`, `SourceRule`, `SEARCH_ENGINES`, `SOCIAL_NETWORKS`, `PAID_CLICK_IDS`; token `AUDIENCE_SOURCES` (`SourceRuleRegistry`) |
| Records | token `ACQUISITIONS` (`AcquisitionService`): `record`, `backfill`, `classify`, `first` |
| Figures | token `AUDIENCE` (`AudienceService`): `options`, `acquisition`, `geo`, `devices`, `reach`, `languages`, `refreshSnapshots` |
| Routes | `audienceConsole`: pass it to `consoleRoutes(app, { extensions: [audienceConsole] })` |
| Tables | `audienceAcquisitions`, `audienceSeoQueries`, `audienceSeoPages`, `audienceTables`; also `@launchwrighthq/audience/schema` |
| Rollups | custom sources (`defineSource` of `stats`) `audience-acquisitions` (measure `new`) and `audience-active-days` (measure `active`) on `STATS` of `@launchwrighthq/stats` |
| Job | `audience.snapshots` (every 10 minutes, on one replica) |
| Command | `lw audience backfill [--tenant <id>]` |
| Users list | the filters `reach` and `telegram` of `USER_LIST_FILTERS` of `auth`; `telegram` adds the Telegram handle to the search box |
| Testing | `@launchwrighthq/audience/testing`: `makeAcquisition`, `insertAcquisitions`, `makeSourceInput`, `searchConsoleContract`, `SearchConsoleContractKit`, `SECRET_MARK`, `WINDOW` |

The provider needs `db`, `rbac`, `auth`, `analytics`, `stats` and `cache`. It uses `notify`,
`payments`, `telegram` and `queue` when the app has them.

## The acquisition record

`audience.acquisitions` holds one row per user: `tenant_id`, `user_id`, `source`, `channel`,
`rule`, `surface`, `utm_source`, `utm_medium`, `utm_campaign`, `click_id_name`, `referrer_host`,
`landing`, `in_app`, `start_param` and `created_at` (the creation time of the user).

- `auth.user_created` and `auth.visitor_attached` write the row from the visitor that the user
  became, with `insert ... on conflict do nothing`. The first door wins.
- A visitor counts when it attached within `audience.attachWindowMs` (10 minutes) of the
  creation. A user with no such visitor gets `direct` with rule `no-visitor`. Only a `no-visitor`
  row takes the door of a visitor that attaches later inside the window.
- After the write, the module emits `audience.user_acquired`.

The input comes from `first_touch` and `referral` of `auth.visitors`. `utm` takes `utm_source` or
`source` (the same for medium and campaign). `clickId` names the click id as `gclid=<value>`, or
`utm` holds a key such as `gclid`. A client may add `userAgent`, `landing` and `startParam` to the
first touch. A referral with a string `inviterId` names an inviting user.

## Rules

`classifySource` applies the rules in order. The first match wins.

| Order | Rule name | Matches | Source | Channel |
|---|---|---|---|---|
| 1 | the product rule name | a rule of `audience.sources` | the rule's source | the rule's channel, or the string that `match` gives |
| 2 | `invite` | the referral names an inviting user | `invite` | `invite` |
| 3 | `utm-paid` | UTM medium `cpc`, `ppc`, `paid`, `display` or `ads` | `paid` | the UTM source |
| 4 | `utm-email` | UTM medium `email` or `newsletter` | `email` | the UTM source |
| 5 | `utm-social` | UTM medium `social`, or a UTM source on the social list | `social` | the network |
| 6 | `click-id` | `gclid`, `msclkid`, `yclid`, `ttclid`, `twclid` or `li_fat_id` | `paid` | the network of the click id |
| 7 | `fbclid` | `fbclid` | `social` | `facebook` |
| 8 | `search-referrer` | a referrer on the search engine list | `search` | the engine |
| 9 | `social-referrer` | a referrer on the social list | `social` | the network |
| 10 | `in-app` | an Instagram, Facebook or TikTok in-app browser | `social` | the network |
| 11 | `referrer` | any other referrer | `websites` | the registrable domain |
| 12 | `telegram-start` | a Telegram start parameter, with `telegram` on | `telegram-link` | `telegram` |
| 13 | `direct` | nothing above | `direct` | `direct` |

A referrer under a host of `audience.ownHosts` counts as no referrer. `audience.searchEngines` and
`audience.socialNetworks` add hosts per channel; a new channel joins its list.

Another module adds a rule to the token `AUDIENCE_SOURCES` (`SourceRuleRegistry`), such as the
Partner rule of `partners`. These rules run after the rules of `audience.sources`, in the order of
registration, and before the framework rules. A second rule of one name throws
`audience.source.duplicate`.

## Active days

`auth` emits `auth.user_active` on the request that moves `last_seen_at` of a user to a new UTC
day. The module tracks it as the analytics event `auth.user.active`, once per user and day.
The custom source `audience-active-days` of the `stats` module counts it by the acquisition of the
user. The job `stats.run` keeps both sources current, and a read before its first run counts live.

## Endpoints

Each needs `audience.read` and takes `tenant=<id>`. An operator with `audience.read` in a global
role reads every tenant without `tenant=`; any other operator reads the tenant of the session.
Another tenant without `audience.read` there gives 403 `audience.tenant.denied`.

| Endpoint | Answer |
|---|---|
| `GET /v1/console/audience/options` | `{ ranges, defaultRange }`: the ranges of `audience.ranges`, and `30d` as the start range when offered, else the first range. Takes no `tenant=`. |
| `GET /v1/console/audience/acquisition?range=&by=&mode=` | `by`: `engine`, `social`, `source`, `channel`; `mode`: `new`, `active`. Rows with shares and one bucket per hour (`today`, `yesterday`) or day. |
| `GET /v1/console/audience/geo?range=&metric=&currency=` | Users by the country of the first device. `paying` and `revenue` give 404 `audience.card.off` without `payments`, and 403 `audience.payments.denied` without `payments.read`. |
| `GET /v1/console/audience/devices?range=` | Groups `telegram`, `pwa`, `web`, each with OS rows. |
| `GET /v1/console/audience/reach` | Channel rows of the modules that are on, the Telegram states and the push prompt outcomes. |
| `GET /v1/console/audience/languages` | The Interface column and each column of `audience.languageColumns`. |

A range outside `audience.ranges` gives 400 `audience.range.off`. Each answer stays in the cache
for `audience.cacheTtlMs` (60 s), shared by every replica. One replica computes a key at a time:
the others wait for its value. Devices, reach and languages read the snapshots of job
`audience.snapshots`.

The page draws each card head and its placeholder at once. The range select stays disabled, and
no card reads its figures, until `options` answers. Each placeholder takes the height of the
loaded card: a bar list keeps the height of its row limit and the Others row.

## Volume

The playground seed `audience-volume` writes 50 000 users over 90 days: visitors with first
touches, acquisitions, about 58 000 devices, Telegram and web push rows, and 350 000 active days.
The test `playground/tests/integration/audience-volume.test.mts` times each card request on it,
with the answer cache cleared before each request. Without `LW_TEST_AUDIENCE_VOLUME=1` it seeds
1 000 users on PGlite.

```bash
cd playground && LW_TEST_AUDIENCE_VOLUME=1 lw test tests/integration/audience-volume.test.mts
```

Readings of 2026-12-13, on a devbox host with 48 CPUs at a load average of 41 to 110, with
PostgreSQL 16.16. Each cell is the slowest request of the card, over `30d` and `all` and, for an
acquisition card, over New and Active. "Cache cold" is the state that the jobs keep: the rollups
cover the range and the snapshots are fresh. "No job run" is the state before the first run of
the rollup and snapshot jobs, where each read counts live.

| Card | Cache cold (ms) | No job run (ms) |
|---|---|---|
| Geo (`new`) | 347 | 322 |
| Users by search engine | 480 | 1 470 |
| Users by social media | 482 | 1 029 |
| Users by source | 568 | 1 378 |
| Users by channel | 562 | 1 493 |
| Devices | 27 | 454 |
| Notifications | 17 | 731 |
| Languages | 16 | 502 |
| SEO keywords | 165 | 130 |
| Pages by SEO | 50 | 43 |

The Active count reads the distinct users of the range first and then joins their acquisitions:
one row per user, not one per active day. Before that change, Active on `30d` gave 504 after the
request timeout at this volume.

## Config keys

Section `audience`:

| Key | Default | Meaning |
|---|---|---|
| `ranges` | all five | The ranges `today`, `yesterday`, `7d`, `30d`, `all` that the cards offer. |
| `sources` | `[]` | Product rules `{ name, source, channel?, match(input) }`, before the framework rules. |
| `searchEngines`, `socialNetworks` | `{}` | Extra hosts per channel. |
| `ownHosts` | `[]` | The hosts of the project. |
| `attachWindowMs` | `600000` | The attach window of the first door. |
| `searchConsole` | `{ sites: [], cron: '23 4 * * *', days: 3 }` | The search console sites per tenant, with a secret reference per engine. |
| `languageColumns` | `[]` | `{ key, label, read, fallback? }`: language columns after Interface. |
| `pageEntity` | `null` | `{ label, resolve(url) }`: the entity of a page for the Pages card. |
| `cache` | the default driver | The cache driver of the answers. |
| `cacheTtlMs` | `60000` | How long an answer holds. |
| `snapshotsCron` | `*/10 * * * *` | With `queue`, the cron of job `audience.snapshots`. Null: not scheduled. |

## Tests

```bash
pnpm lw-test modules/audience     # PGlite with auth, analytics and the console
```
