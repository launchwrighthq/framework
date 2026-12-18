---
title: Audience
sources:
  - modules/audience/README.md
  - modules/audience/module.toml
  - modules/audience/ts/src/config.mts
  - modules/audience/ts/src/provider.mts
  - modules/audience/ts/src/routes.mts
  - modules/audience/ts/src/http/audience.mts
  - modules/audience/ts/src/services/ranges.mts
  - modules/audience/ts/src/services/classify.mts
  - modules/audience/ts/src/services/hosts.mts
  - modules/audience/ts/src/services/acquisitions.mts
  - modules/audience/ts/src/services/language-figures.mts
  - modules/audience/ts/src/services/user-filters.mts
  - modules/audience/ts/src/services/seo-import.mts
  - modules/audience/ts/src/services/seo-secrets.mts
  - modules/audience/ts/src/drivers/search-console/contract.mts
  - modules/audience/ts/src/drivers/search-console/google.mts
  - modules/audience/ts/src/drivers/search-console/bing.mts
  - modules/audience/ts/src/drivers/search-console/yandex.mts
  - modules/audience/ts/src/commands/backfill.command.mts
  - modules/audience/ts/src/commands/seo-backfill.mts
  - modules/audience/ts/src/console/services/pages.mts
  - modules/console/ts/src/react/services/world-map.tsx
  - modules/audience/ts/src/testing/index.mts
  - modules/audience/ts/src/testing/contract.mts
  - modules/console/ts/src/react/services/audience-cards.tsx
  - playground/apps/api/src/domain/audience/extension.mts
  - playground/apps/console/src/components/note-shares-card.tsx
  - playground/packages/db/seeds/audience.mts
synced:
  commit: a80aa1268
  hash: sha256:0122f5845144de90820168540ecafdc2d0888a9190649efeb7614cbd74071fe5
---

# Audience

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Classifying the First Door](#classifying-the-first-door)
  - [The Rules](#the-rules)
  - [Your Own Hosts and Extra Hosts](#own-hosts)
- [Extending the Module](#extending-the-module)
  - [A Source Rule](#a-source-rule)
  - [A Language Column](#a-language-column)
  - [A Page Resolver](#a-page-resolver)
  - [A Product Card](#a-product-card)
- [Search Console Import](#search-console-import)
  - [Google](#google)
  - [Bing](#bing)
  - [Yandex](#yandex)
- [The Audience Page](#the-audience-page)
- [Backfill](#backfill)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `audience` module tells the operator where users come from, on which devices, how to reach
them and in which language. It writes one acquisition record per user from the first visit, counts
active days, and imports search console keywords and pages. The console page `/audience` shows the
figures in cards, each with its own range. Every answer is cached for 60 seconds and shared by all
replicas. This page turns the module on in the `podcasts` project and adds a source rule for shared
episode links.

## Adding the Module {#adding-the-module}

```bash
lw add audience
```

The module needs `auth`, `analytics`, `stats`, `db`, `cache` and `console`. It reads `payments`,
`notify`, `telegram` and `tenancy` when the project has them: without `payments` the Geo card has
no Paying and Net revenue switch, and without `notify` and `telegram` the Notifications card is
gone. Mount the console extension on the server and the page in the console app:

```ts
// apps/api/src/main.mts
import { audienceConsole } from '@launchwrighthq/audience';

const consoleTable = consoleRoutes(app, { extensions: [episodesConsole, audienceConsole] });
```

```tsx
// apps/console/src/main.tsx
import { AUDIENCE_PAGES } from '@launchwrighthq/audience/console/react';

const pages = [...(await genericPages()), ...AUDIENCE_PAGES, ...discovered];
```

A project that does not mount `audienceConsole` gets 404 on every audience endpoint, and the
sidebar shows no Audience item. The page needs the leaf `audience.read`. The module adds the tables
`audience.acquisitions`, `audience.seo_queries` and `audience.seo_pages`; run `lw db diff audience`
and `lw db migrate` after `lw add`.

## Classifying the First Door {#classifying-the-first-door}

When `auth` creates a user, the module reads the visitor that the user became: its `first_touch`
and its `referral`. `classifySource` gives a source, a channel and the name of the rule that
matched. The record is written with `insert ... on conflict do nothing`, so the first door wins and
a later event never changes it.

### The Rules {#the-rules}

The rules run in order, and the first match wins:

| Order | Rule | Source | Channel |
|---|---|---|---|
| 1 | Each rule of `audience.sources`, in its order. | The rule's source. | The rule's channel. |
| 2 | The referral names an inviting user (`inviterId`). | `invite` | `invite` |
| 3 | UTM medium `cpc`, `ppc`, `paid`, `display` or `ads`. | `paid` | The UTM source. |
| 4 | UTM medium `email` or `newsletter`. | `email` | The UTM source. |
| 5 | UTM medium `social`, or a UTM source on the social list. | `social` | The network. |
| 6 | A paid click id: `gclid`, `msclkid`, `yclid`, `ttclid`, `twclid`, `li_fat_id`. | `paid` | The network of the click id. |
| 7 | `fbclid`. | `social` | `facebook` |
| 8 | A referrer on the search engine list. | `search` | The engine. |
| 9 | A referrer on the social list. | `social` | The network. |
| 10 | An Instagram, Facebook or TikTok in-app browser. | `social` | The network. |
| 11 | Any other referrer. | `websites` | Its registrable domain. |
| 12 | A Telegram start parameter, with `telegram` on. | `telegram-link` | `telegram` |
| 13 | Nothing above. | `direct` | `direct` |

Rule 10 reads the user agent of the first touch, and rule 12 reads its start parameter. `auth`
stores both when the client posts `POST /auth/visitor`: the user agent from the request header, and
the start parameter from a Mini App `initData` that it checks. See
[Devices, Visitors and Linked Accounts](../security/authentication.md#devices-visitors-linked-accounts).

The search engine list is Google, Bing, Yandex, DuckDuckGo, Brave Search, Yahoo, Ecosia, Baidu,
Naver, Seznam, Qwant and Startpage. The social list is Facebook, Instagram, TikTok, YouTube, X,
Telegram, VK, Reddit, LinkedIn, Pinterest and Threads.

### Your Own Hosts and Extra Hosts {#own-hosts}

A referrer under a host of `audience.ownHosts` counts as no referrer, so a visit from your own
pages is never `websites`. `audience.searchEngines` and `audience.socialNetworks` add hosts per
channel. A new channel joins its list:

```ts
// launchwright.config.ts
audience: {
  ownHosts: ['podcasts.example'],
  searchEngines: { kagi: ['kagi.com'] },
},
```

## Extending the Module {#extending-the-module}

A product adds four things through config and props: a source rule, a language column, a page
resolver and a card. The playground does each one in
`apps/api/src/domain/audience/extension.mts` and `apps/console/src/components/note-shares-card.tsx`.

### A Source Rule {#a-source-rule}

A rule of `audience.sources` is `{ name, source, channel?, match(input) }`. It runs before the
framework rules. `match` gets the `SourceInput` (UTM values, the referrer, the start parameter, the
landing page, the user agent and the referral). It returns `true` to take the rule's channel, a
string to name the channel, or a false value to pass:

```ts
// apps/api/src/domain/audience/extension.mts
import type { SourceInput } from '@launchwrighthq/audience';

export const episodeShareRule = {
  name: 'episode-share',
  source: 'episode-share',
  channel: 'link',
  match: (input: SourceInput) => (input.utmSource === 'episode-share' ? (input.utmMedium ?? true) : false),
};
```

```ts
// launchwright.config.ts
import { episodeShareRule } from './apps/api/src/domain/audience/extension.mts';

audience: { sources: [episodeShareRule] },
```

The rule name lands in `audience.acquisitions.rule`, so a figure can be traced to the rule that
made it.

Another module adds a rule in code through the token `AUDIENCE_SOURCES`. These rules run after the
rules of `audience.sources`, in the order of registration, and before the framework rules. A second
rule of one name throws `audience.source.duplicate`. The `partners` module registers its Partner
rule there at boot:

```ts
import { AUDIENCE_SOURCES } from '@launchwrighthq/audience';

app.get(AUDIENCE_SOURCES).register(episodeShareRule);
```

### A Language Column {#a-language-column}

The Languages card shows the Interface column (`auth.users.locale`) and each column of
`audience.languageColumns`. A column is `{ key, label, read, fallback? }`. `read({ db, tenantIds })`
gives `{ userId, tenantId, value }` rows, where `value` is null when the user set nothing. With
`fallback`, a user with no value counts with the value of that earlier column, and only the users
with a value of their own count as "Chosen by":

```ts
export const audioLanguage = {
  key: 'audio',
  label: 'Audio',
  read: async ({ db, tenantIds }) => readAudioLanguages(db, tenantIds),
  fallback: 'interface',
};
```

### A Page Resolver {#a-page-resolver}

`audience.pageEntity` is `{ label, resolve(url) }`. `resolve` gives `{ id, title, href? }` for a
page that belongs to an entity, or null. The Pages by SEO card then groups the pages by entity,
takes its title from `label`, and links each entity to `href`:

```ts
const EPISODE = /^\/episodes\/([a-z0-9-]+)$/;

export const episodePages = {
  label: 'Episodes',
  resolve: (url: string) => {
    const slug = EPISODE.exec(new URL(url).pathname)?.[1];
    return slug === undefined ? null : { id: slug, title: slug, href: `/episodes?slug=${slug}` };
  },
};
```

### A Product Card {#a-product-card}

`ConsoleApp` takes `audienceCards`. Each card is `{ id, after, permission?, wide?, component }`.
`after` names the framework card it follows: `geo`, `engine`, `social`, `source`, `channel`,
`devices`, `reach`, `languages`, `seo-queries` or `seo-pages`. The component gets the tenant of the
brand select and the range to start on:

```tsx
// apps/console/src/components/episode-shares-card.tsx
import { type AudienceCardProps, useConsole, usePoll } from '@launchwrighthq/console/react';
import { Card } from '@launchwrighthq/ui/react';

export function EpisodeSharesCard({ tenant, range }: AudienceCardProps) {
  const { client } = useConsole();
  const query = { range, by: 'source', mode: 'new', ...(tenant === null ? {} : { tenant }) };
  const poll = usePoll((signal) => client.get<{ rows: Array<{ key: string; value: number }> }>('/audience/acquisition', query, signal), null, { key: JSON.stringify(query) });
  const shared = poll.data?.rows.find((r) => r.key === 'episode-share')?.value ?? 0;
  return <Card title="Users from shared episodes">{shared}</Card>;
}
```

```tsx
<ConsoleApp pages={pages} audienceCards={[{ id: 'episode-shares', after: 'source', component: EpisodeSharesCard }]} brand="Podcasts" />
```

## Search Console Import {#search-console-import}

The job `audience.search-console` reads the keywords and the pages of each configured site once a
day, on one replica. It reads the last `audience.searchConsole.days` days (default 3) and upserts
`audience.seo_queries` and `audience.seo_pages`. A second run of the same window changes no row.
The position is weighted by impressions. Each site names its tenant, its address and, per engine,
the reference of a secret in the `secrets` module:

```ts
audience: {
  searchConsole: {
    sites: [
      {
        tenantId: '00000000-0000-0000-0000-000000000000',
        address: 'sc-domain:podcasts.example',
        engines: {
          google: { secret: 'audience/google' },
          bing: { secret: 'audience/bing', address: 'https://podcasts.example/' },
          yandex: { secret: 'audience/yandex' },
        },
      },
    ],
  },
},
```

The module reads each secret through the `secrets` module and never logs a value. A failed site
and engine is logged by its error code, and the other sites still import. Name each reference in
the env example of the project with no value.

### Google {#google}

Create a service account in Google Cloud, and add its email as a user with read access to the
property in Search Console. Store the JSON key of the account as the secret. The `google` driver
signs its own token and calls `searchAnalytics.query`. It reads 480 days back at most.

### Bing {#bing}

Verify the site in Bing Webmaster Tools and create an API key there. Store the key as the secret.
The `bing` driver calls `GetQueryStats` and `GetPageStats`. It turns `sc-domain:x` into
`https://x/`; set `address` when Bing names the site another way. It reads 180 days back at most.

### Yandex {#yandex}

Verify the host in Yandex Webmaster and create an OAuth token for the Webmaster API. Store the
token as the secret. The `yandex` driver reads `search-queries/popular`, one day per call.
Yandex gives no page report, so it imports keywords only. It reads 180 days back at most.

`lw audience seo backfill [--days <n>] [--tenant <id>] [--engine <name>]` reads the history once,
480 days by default and each engine up to its own limit. It exits 1 when a site failed.

## The Audience Page {#the-audience-page}

The page `/audience` sits in the People group. Top to bottom it shows:

| Card | What it shows |
|---|---|
| Geo | A world map and the top 8 countries, by new users, paying users or net revenue. |
| Users by search engine, social media, source and channel | A New and Active switch, a bar list and a stacked per-day chart. |
| Devices | Telegram, Installed PWA and Web, each with OS rows. A user on two surfaces counts twice. |
| Notifications | Telegram, web push, email and turned all off, each with "See who". |
| Languages | Interface and each product column, with "Chosen by". |
| SEO keywords | Query, clicks, impressions, CTR and position, with an engine switch. |
| Pages by SEO | Pages, or entities with a page resolver, with clicks, impressions and position. |

Config `audience.ranges` names the ranges that the cards offer, among `today`, `yesterday`, `7d`,
`30d` and `all` (default all five). The page reads them once from
`GET /v1/console/audience/options`, which answers `{ ranges, defaultRange }`. Each card starts on
`30d` when the config offers it, else on the first configured range. The two search console cards
offer only `7d`, `30d` and `all`, and the page leaves them out when the config offers none of the
three. A request for a range outside the config gets 400 `audience.range.off`:

```ts
audience: {
  ranges: ['7d', '30d', 'all'],
},
```

The page draws the head and the placeholder of each framework card at once. Until the options
answer, the range select of each card stays disabled and no card reads its figures. Then each card
reads on its start range. A failed read of the options shows an error with Retry above the cards.
A product card mounts once the options answer, because it takes its start range as a prop.

Each placeholder has the shape and the height of the loaded card, so the page does not jump when
the figures arrive. A bar list keeps the height of its row limit and the Others row: 9 rows on
Geo, 6 on the acquisition cards and 5 in each Languages column. Devices draws its three groups
with their fixed OS rows, and Notifications draws the rows of the modules that are on.

The Geo map is the kit world map of `@launchwrighthq/console/world-map`
([Console Pages](../basics/console-pages.md#world-map)). It draws a dot for each country too small
to see as a shape, such as Singapore or Malta.
A dot has the shade of its value, like a shape, and its radius grows with the square root of the
value, from 2.5 to 7 map units. Hover a dot or a shape for the country, its value and its share.

With `tenancy` on and two or more tenants that the operator may read, an "All brands" select sits
in the title row. A pick adds `tenant=<id>` to every card's request. "See who" opens the users page
with the filter `reach=<channel>` or `telegram=<state>`; the module registers both filters on
`USER_LIST_FILTERS` of `auth`.

The search box of the users page finds a Telegram handle too. The `telegram` module adds that
search itself, so it works with this module off. See
[Users, Chats and Links](../digging-deeper/telegram.md#users-chats-and-links).

## Backfill {#backfill}

A project that turns the module on later has users with no acquisition record. Run the backfill
once. It classifies each user from the visitor row that the user became, 1 000 users per
transaction. A user with no visitor row gets `direct` with the rule `backfill`:

```bash
lw audience backfill
```

The playground has a seed with 40 users over 40 days, their visitors and their devices. Seed it and
classify it:

```bash
lw db seed audience
lw audience backfill
```

## Testing {#testing}

`@launchwrighthq/audience/testing` gives `makeSourceInput`, `makeAcquisition`,
`insertAcquisitions` and the search console contract suite. A unit test of a source rule calls `classifySource` with no database:

```ts
import { classifySource } from '@launchwrighthq/audience';
import { makeSourceInput } from '@launchwrighthq/audience/testing';
import { expect, it } from 'vitest';
import { episodeShareRule } from '../../src/domain/audience/extension.mts';

it('classifies a shared episode link before the framework rules', () => {
  const input = makeSourceInput({ utmSource: 'episode-share', utmMedium: 'telegram' });
  expect(classifySource(input, { rules: [episodeShareRule] })).toMatchObject({ source: 'episode-share', channel: 'telegram', rule: 'episode-share' });
});
```

The `fake` search console driver gives fixed rows, so the import runs in a test with no network.
Every driver runs the `search-console` contract suite; the `google`, `bing` and `yandex` drivers
run it on recorded HTTP. The testing export gives the suite as `searchConsoleContract(kit)`, with
its kit type `SearchConsoleContractKit` and the window `WINDOW` that each case reads. Each
credential of the kit holds `SECRET_MARK`, and the suite fails when a row or an error holds it. A
driver of your own runs the same suite:

```ts
import { runContract } from '@launchwrighthq/kernel/testing';
import { SECRET_MARK, searchConsoleContract } from '@launchwrighthq/audience/testing';
import { PodcastsSearchConsole } from '../../src/domain/audience/search-console.mts';

const site = { address: 'sc-domain:podcasts.example', credential: `${SECRET_MARK}-key` };
const refusedSite = { address: 'sc-domain:podcasts.example', credential: `${SECRET_MARK}-refused` };
runContract(
  searchConsoleContract({ site, refusedSite, refused: () => new PodcastsSearchConsole({ refused: [refusedSite.credential] }) }),
  () => new PodcastsSearchConsole(),
);
```

The playground test `tests/integration/audience.test.mts` seeds users, runs the backfill and reads
the source and language endpoints.

The playground test `tests/integration/audience-volume.test.mts` times each card request with the
answer cache cleared. With `LW_TEST_AUDIENCE_VOLUME=1` it reads the seed `audience-volume`: 50 000
users over 90 days on PostgreSQL. Without the flag it seeds 1 000 users on PGlite. The module README
holds the readings of each card, with the rollups run and before the first run.

```bash
cd playground && LW_TEST_AUDIENCE_VOLUME=1 lw test tests/integration/audience-volume.test.mts
```

## Reference {#reference}

- [Module audience](../reference/modules/audience.md): every config key, export and table.
- [Driver kind search-console](../reference/drivers/audience-search-console.md): the drivers and
  their config.
- [Analytics](analytics.md): the events that the Active figures read.
- [Rollups](../database/rollups.md): the `stats` module that counts the acquisitions and the active
  days.
- [Console Pages](../basics/console-pages.md): the page shell, the data grid and the widgets.
