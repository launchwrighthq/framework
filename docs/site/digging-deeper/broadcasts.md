---
title: Broadcasts
sources:
  - modules/broadcasts/README.md
  - modules/broadcasts/module.toml
  - modules/broadcasts/ts/src/config.mts
  - modules/broadcasts/ts/src/tokens.mts
  - modules/broadcasts/ts/src/provider.mts
  - modules/broadcasts/ts/src/routes.mts
  - modules/broadcasts/ts/src/permissions.mts
  - modules/broadcasts/ts/src/services/campaigns.mts
  - modules/broadcasts/ts/src/services/audience.mts
  - modules/broadcasts/ts/src/services/words.mts
  - modules/broadcasts/ts/src/services/templates.mts
  - modules/broadcasts/ts/src/services/groups.mts
  - modules/broadcasts/ts/src/services/translate.mts
  - modules/broadcasts/ts/src/services/message.mts
  - modules/broadcasts/ts/src/services/audience-scope.mts
  - modules/broadcasts/ts/src/services/markup.mts
  - modules/broadcasts/ts/src/services/campaign-sending.mts
  - modules/broadcasts/ts/src/testing/index.mts
synced:
  commit: 2f1370342
  hash: sha256:de758b9882bef68aae7a1e83df7bb50289c71e0961507d051ce75fa177313ec5
---

# Broadcasts

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
- [Creating a Campaign](#creating-a-campaign)
  - [Words and Locales](#words-and-locales)
  - [Choosing the Audience](#choosing-the-audience)
  - [Your Own Criteria](#your-own-criteria)
  - [A Scope of Your Module](#audience-scope)
  - [Markup Tokens](#markup-tokens)
- [Sending a Campaign](#sending-a-campaign)
  - [Sending Through One Bot](#sending-through-one-bot)
  - [Scheduling a Send](#scheduling-a-send)
  - [Pausing, Resuming and Cancelling](#pausing-resuming-and-cancelling)
  - [How a Send Runs](#how-a-send-runs)
  - [Page Steps](#page-steps)
- [Templates and Translation](#templates-and-translation)
- [A/B Groups](#ab-groups)
- [Stats](#stats)
- [API Routes](#api-routes)
- [The Console Pages](#the-console-pages)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A broadcast sends one message to an audience on any `notify` channel. An operator writes the
words for each locale, picks the channels and the audience, and sends now or later. The operator
can pause and resume the campaign, also after a restart of your servers, and reads the sent,
failed, opened and converted counts per campaign. This page announces a new season to the
listeners of the `podcasts` project in English and German. Use `notify` for a message that one
user action triggers, and `broadcasts` for a message that a person writes for many users.

## Adding the Module {#adding-the-module}

```bash
lw add broadcasts
```

`lw add` also adds the modules that `broadcasts` requires: `kernel`, `db`, `http`, `queue`,
`rbac`, `auth`, `notify` and `api`. `abtests` and `llm` are optional. The `console` submodule
adds the operator pages. Then create the tables and run a worker, as
[Queues](queues.md#running-the-worker) shows:

```bash
lw db schema
lw db diff broadcasts
lw db migrate
```

The module adds the tables `broadcasts_campaigns`, `broadcasts_recipients` and
`broadcasts_templates`, the jobs `broadcasts.start`, `broadcasts.expand` and `broadcasts.resume`,
and the permissions `broadcasts.read`, `broadcasts.write`, `broadcasts.send` and
`broadcasts.templates.write`. It reads no env key.

## Configuration {#configuration}

The config section is `broadcasts`. `channels` lists the notify channels that a campaign may
use. Each one needs a driver in the `notify` section. The `podcasts` project sends to the inbox
and to Telegram:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    notify: { drivers: { telegram: { botToken: process.env['TELEGRAM_BOT_TOKEN'] }, 'in-app': {} } },
    broadcasts: {
      channels: ['in-app', 'telegram'],
      pageSize: 500,
      conversion: { event: 'listen', withinHours: 48 },
    },
  },
});
```

| Key | Default | Meaning |
|---|---|---|
| `channels` | `['in-app']` | The notify channels that a campaign may use. |
| `pageSize` | `500` | The people per page job. |
| `pageLeadMs` | `2000` | The next page job runs this long before the last row of the page is due. |
| `staleMs` | `600000` | The repair pass queues a lost page job or a lost row again after this long. |
| `cron` | `* * * * *` | The schedule of the jobs `broadcasts.start` and `broadcasts.resume`. |
| `conversion` | none | `{ event, withinHours }`: the event that counts as a conversion of a campaign row. |
| `routes` | none | `prefix`, `disable` and `replace` move, turn off or replace the API routes by id. |

## Creating a Campaign {#creating-a-campaign}

The token `BROADCASTS` gives the `CampaignService`. Every method takes the tenant first. A new
campaign is a `draft`:

```ts
import { BROADCASTS } from '@launchwrighthq/broadcasts';

const campaign = await app.get(BROADCASTS).create(tenantId, {
  name: 'Season 3 announcement',
  channels: ['in-app', 'telegram'],
  audience: { locales: ['de', 'en'], lastSeen: { maxDays: 30 } },
  words: {
    fallback: 'en',
    byLocale: {
      en: { title: 'Season 3 is here', text: 'All ten episodes are out now.', action: { label: 'Listen', url: '/seasons/3' } },
      de: { title: 'Staffel 3 ist da', text: 'Alle zehn Folgen sind jetzt online.', action: { label: 'Anhören', url: '/seasons/3' } },
    },
  },
  createdBy: operatorId,
});
```

Only a `draft` or a `scheduled` campaign changes with `update(tenantId, id, patch)`. A change of a
`scheduled` campaign moves it back to `draft` with no send time. So the changed words and audience
go out only after a holder of `broadcasts.send` sends them again. Only a `draft` or a `cancelled`
campaign is deleted with `remove`.

### Words and Locales {#words-and-locales}

`words` is `{ fallback, byLocale }`. Each locale has one message: `text` (required, 4096
characters at most), `title`, `html`, `action` and `image`. The `telegram` channel sends the `image`
address as a photo with the text as its caption. When the text is over 1,024 characters, or Telegram
refuses the picture, the message goes as a text with a large preview of the picture above it. The other channels get the address in `data.image`. A reader gets the message of their locale, then
of its language, then of the fallback locale. A reader with `de-AT` gets the German message. The
fallback locale needs a message. The `action.url` is an `http:` or `https:` URL or a path such as
`/seasons/3`, and it carries the open mark of the row, so the open tracking route of `notify` counts the
open.

The notify type of each row is `broadcasts.message`. A reader turns broadcasts off per channel
with it, and the `email` channel sends its unsubscribe link. With `broadcasts.conversion` set,
`notify.convert(userId, event)` counts a conversion of the newest row of the reader.

### Choosing the Audience {#choosing-the-audience}

The audience is a JSON object of criteria. Each criterion gives one SQL condition on `auth_users`,
so the live count and each page read one query. The audience holds the active users of the
campaign tenant:

| Criterion | Value | Keeps |
|---|---|---|
| `locales` | locale tags | A user whose locale or language is in the list. |
| `channels` | channel names | A user that a channel can reach: `in-app` always, `email` with an address, `webpush` and `expo` with a subscription, `telegram` with a Telegram identity. |
| `signupAge` | `{ minDays?, maxDays? }` | A user who signed up between the two ages. |
| `lastSeen` | `{ minDays?, maxDays? }` | A user last seen between the two ages. `minDays` keeps a user never seen. |
| `tenants` | tenant ids | The users of these tenants. Only a campaign of the platform tenant may name another tenant. |
| `roles` | role slugs | A user who holds one of the roles. |

`count(tenantId, audience)` gives the live count before you send:

```ts
const people = await app.get(BROADCASTS).count(tenantId, { locales: ['de'] });
```

An unknown criterion gives 400 `broadcasts.audience.unknown`, a bad value 400
`broadcasts.audience.invalid`, and a foreign tenant 400 `broadcasts.audience.tenant`.

### Your Own Criteria {#your-own-criteria}

A product adds a criterion and the reach of its own channel. `BROADCAST_CRITERIA` gives the
`AudienceRegistry`:

```ts
import { BROADCAST_CRITERIA, defineCriterion } from '@launchwrighthq/broadcasts';
import { z } from '@launchwrighthq/kernel';
import { users } from '@launchwrighthq/auth/schema';
import { sql } from 'drizzle-orm';

app.get(BROADCAST_CRITERIA).register(
  defineCriterion({
    key: 'subscribed',
    label: 'Follows at least one show',
    schema: z.boolean(),
    where: () => sql`${users.id} in (select user_id from follows)`,
  }),
);
app.get(BROADCAST_CRITERIA).reach('sms', () => sql`${users.id} in (select user_id from phones)`);
```

A criterion key is a camel case name. `where` may give a promise, for a condition that needs a read
first. The live count and each page ask it again, so keep the read small.

### A Scope of Your Module {#audience-scope}

A module limits the audience of its own campaigns with a scope, such as "the listeners of one
partner". The scope condition joins every criterion with AND, so no criterion reaches a person
outside it. Only server code sets a scope: the API routes and the console take none.

```ts
import { BROADCAST_CRITERIA, defineScope } from '@launchwrighthq/broadcasts';

app.get(BROADCAST_CRITERIA).scope(
  defineScope({
    key: 'podcasts.show',
    label: 'The followers of one show',
    schema: z.object({ show: z.uuid() }),
    where: (v) => sql`${users.id} in (select user_id from follows where show_id = ${v.show})`,
    live: async (v, { db }) => showIsLive(db, v.show),
  }),
);
await campaigns.create(tenantId, { name, channels, words, audience: { criteria: {}, scope: { key: 'podcasts.show', value: { show } } } });
```

An unknown scope gives 400 `broadcasts.audience.scope`. `update` without a scope keeps the stored
one. A scope of another key, or a scope on a campaign that had none, gives 409
`broadcasts.scope.fixed`. Each page job asks `live` first. False cancels the campaign with
`last_error` `broadcasts.scope.closed` (`SCOPE_CLOSED`), and its pending rows end as cancelled.

The `partners` module uses the scope `partners.partner`, so a partner broadcast reaches only the
users of that partner. See [Partners](../payments-growth/partners.md#broadcasts).

### Markup Tokens {#markup-tokens}

A markup token is a `{key}` in the words that a page job fills per reader. A product registers each
token with the values of one page of readers, so one query serves one page:

```ts
import { BROADCAST_MARKUP, defineMarkupToken } from '@launchwrighthq/broadcasts';

app.get(BROADCAST_MARKUP).register(
  defineMarkupToken({ key: 'firstName', label: 'First name', example: 'Ada', values: ({ db, userIds }) => firstNames(db, userIds) }),
);
```

The job replaces each registered token in the title, the text, the HTML body (escaped) and the
button label. A reader without a value gets `fallback`, else the empty text. An unknown `{key}`
stays as written, and the link never changes. `MarkupRegistry.example(message)` gives the preview.

## Sending a Campaign {#sending-a-campaign}

A campaign moves through these states:

| State | Next state | Action |
|---|---|---|
| `draft` | `scheduled`, `sending`, `cancelled` | `send(tenantId, id, { at? })`, `cancel` |
| `scheduled` | `sending`, `cancelled` | The job `broadcasts.start` when `send_at` comes, `cancel` |
| `sending` | `paused`, `done`, `cancelled` | `pause`, the last page with no pending row, `cancel` |
| `paused` | `sending`, `cancelled` | `resume`, `cancel` |

```ts
await app.get(BROADCASTS).send(tenantId, campaign.id);
```

Another action gives 409 `broadcasts.campaign.state`. An unknown id, or a campaign of another
tenant, gives 404 `broadcasts.campaign.unknown`.

### Sending Through One Bot {#sending-through-one-bot}

`sender` of `CampaignInput` names the sender of the rows, such as one bot of a channel with many.
Each row carries it as `data.sender`. The `telegram` channel of `notify` reads it as the lease of
the managed bot manager of `telegram`, and sends through the bot of that lease with a 429 pausing
that bot only. A channel without senders ignores it.

```ts
await campaigns.create(tenantId, { name, channels: ['telegram'], words, audience, sender: lease.id });
```

A row of a lease that is not active fails with `lease_inactive`, and no row goes out twice. See
[Managed Bots and Leases](telegram.md#managed-bots).

### Scheduling a Send {#scheduling-a-send}

Give `at` to send later. The job `broadcasts.start` runs on `broadcasts.cron` (every minute) and
starts each campaign that is due:

```ts
await app.get(BROADCASTS).send(tenantId, campaign.id, { at: new Date('2026-12-01T09:00:00Z') });
```

`sendAt` of `create` and `update` keeps a planned time on a draft. It starts nothing: only `send`
with `at` schedules the campaign, so a person without `broadcasts.send` can plan the time. Null
clears it:

```ts
await app.get(BROADCASTS).update(tenantId, campaign.id, { sendAt: new Date('2026-12-01T09:00:00Z') });
```

### Pausing, Resuming and Cancelling {#pausing-resuming-and-cancelling}

`pause` holds the rows that wait, with one update statement for the whole campaign. `resume` puts
them back in the queue and queues the page after the cursor. The release runs in chunks of
`notify.campaigns.releaseChunk` rows (default 1,000), with one transaction, one update statement
and one multi-row job insert per chunk. `cancel` ends the pending rows as `failed` with the reason
`broadcasts.cancelled`, and the
stats count them as cancelled. A pause survives a restart, because the state is in the database:

```ts
await app.get(BROADCASTS).pause(tenantId, campaign.id);
await app.get(BROADCASTS).resume(tenantId, campaign.id);
await app.get(BROADCASTS).cancel(tenantId, campaign.id);
```

`CampaignService` emits an event on the kernel event bus after each change commits:
`campaignCreated`, `campaignUpdated`, `campaignDeleted` and `campaignStateChanged`. The payload is
`campaignId`, `tenantId`, `name` and `state`. `campaignStateChanged` follows a move to `scheduled`,
`sending`, `paused`, `done` or `cancelled`. [Events](events.md#listening-for-events) shows a
listener.

### How a Send Runs {#how-a-send-runs}

A send is a chain of `broadcasts.expand` jobs, one per page of `pageSize` people:

1. The job reads the people after the cursor of the campaign (`auth_users` in id order) that the
   criteria select.
2. It picks the A/B group of each person and the message of their locale.
3. In one transaction it writes the delivery rows through `notify.campaigns.enqueue`, one row per
   address in `notify_deliveries`, the rows of `broadcasts_recipients`, the new cursor and the job of
   the next page.

A job whose cursor is not the cursor of the campaign writes nothing, and a paused campaign writes
nothing either. So a second job of one page, or a job after a restart, sends nothing twice. The
unique index of `notify_deliveries` on source, user, channel and address is the last guard.

The `notify.deliver` jobs send the rows. A channel with `limits.perSecond` gets its rows spaced by
`1000 / perSecond` ms, and the next page starts after the last row of the page. Telegram gives 29
per second, and a 429 pauses the whole bot. The job `broadcasts.resume` is the repair pass: it
queues a page job that is overdue by `staleMs` again, puts back the rows whose job a queue lost,
and marks a campaign `done` after its last page when no row of it is pending. Campaign rows are
outside the cap and the send window of automatic notifications.

### Page Steps {#page-steps}

A page step runs your code in the transaction of each page, for example to give each listener a
free episode with the message:

```ts
import { BROADCAST_PAGE_STEPS, definePageStep } from '@launchwrighthq/broadcasts';

app.get(BROADCAST_PAGE_STEPS).register(
  definePageStep({
    key: 'freeEpisode',
    run: async ({ tx, campaign, recipients }) => {
      await episodeGrants.add(tx, campaign.id, recipients.map((r) => r.userId));
    },
  }),
);
```

Each recipient has `userId`, `locale`, `group` and `reached`. A person gets the steps of a campaign
once, also when two accounts became one during the send. The writes of a step commit with the
rows of the page. An error rolls the page back, and the queue runs the job again, so a grant is never
written twice. Write only through `tx`, and make no network call: the transaction holds the lock of
the campaign.

## Templates and Translation {#templates-and-translation}

`Templates` keeps the channels and the words of a campaign under a name that is unique per tenant,
in any letter case. A second template with the same name gives 409 `broadcasts.template.exists`:

```ts
import { BROADCAST_TEMPLATES } from '@launchwrighthq/broadcasts';

await app.get(BROADCAST_TEMPLATES).create(tenantId, {
  name: 'New season',
  channels: ['in-app'],
  words: campaignWords,
  createdBy: operatorId,
});
```

With the `llm` module, `BROADCAST_TRANSLATOR` gives a draft of one message in other locales: one
chat call of the task `broadcasts.translate`. The draft keeps the source link. The console
route `POST /broadcasts/translate` answers 501 `broadcasts.translate.unavailable` without a
translator. A project can bind its own translator to the token.

## A/B Groups {#ab-groups}

A campaign can name a test (`abtest`) and give words per group (`groupWords`). A group without
words gets the campaign words. `BROADCAST_GROUPS` gives the group of each person. The provider binds
it over the `abtests` module when that package and its provider are in the app. The group is the
one that `groupOf` of `abtests` gives, so it matches the group that the person sees elsewhere.
Without the binding, a campaign that names a test gives 400 `broadcasts.abtest.unavailable`. An
unknown test gives 400 `broadcasts.abtest.unknown`.

## Stats {#stats}

`stats(tenantId, id)` gives the `recipients`, the `unreached` people (no address on any channel of
the campaign), and the counts `sent`, `failed`, `pending`, `cancelled`, `opened` and `converted`.
The result has these counts for the whole campaign (`totals`), per A/B group (`groups`) and per
channel (`channels`):

```ts
const stats = await app.get(BROADCASTS).stats(tenantId, campaign.id);
console.log(stats.state, stats.totals.sent, stats.totals.opened);
```

## API Routes {#api-routes}

`broadcastsRoutes(app)` mounts these routes with `auth: ['session', 'api-key']`. The leaves are the
scopes of an API key. Each write writes an `audit` row:

| Id | Route | Leaf |
|---|---|---|
| `broadcasts.list` | `GET /v1/broadcasts?state&page&pageSize` | `broadcasts.read` |
| `broadcasts.create` | `POST /v1/broadcasts` | `broadcasts.write` |
| `broadcasts.get` | `GET /v1/broadcasts/:id` | `broadcasts.read` |
| `broadcasts.update` | `PATCH /v1/broadcasts/:id` | `broadcasts.write` |
| `broadcasts.delete` | `DELETE /v1/broadcasts/:id` | `broadcasts.write` |
| `broadcasts.send` | `POST /v1/broadcasts/:id/send` with `{ at? }` | `broadcasts.send` |
| `broadcasts.pause`, `broadcasts.resume`, `broadcasts.cancel` | `POST /v1/broadcasts/:id/pause`, `/resume`, `/cancel` | `broadcasts.send` |
| `broadcasts.stats` | `GET /v1/broadcasts/:id/stats` | `broadcasts.read` |

The list and `BROADCASTS.list(tenantId, { state, page, pageSize })` take `page` (1 or more, default
1) and `pageSize` (1 to 100, default 25). A bad value fails with `db.page.invalid`. `limit` and
`offset` still work for one release, and are deprecated.

## The Console Pages {#the-console-pages}

`broadcastsConsole` gives the campaign endpoints under `/v1/console/broadcasts`, and three more:
`GET /broadcasts/options` (the criteria with the JSON Schema of each value, the channels and the
states), `POST /broadcasts/audience/count` (the live count) and `POST /broadcasts/translate`. The
templates have their own endpoints. `broadcastsPages` of `@launchwrighthq/broadcasts/console/react`
holds the page `/broadcasts` (the list with a stat strip, state pills, pause, resume, cancel and a
stats drawer) and the composer `/broadcasts/:id`. The list is a tab of the Notifications entry of
the sidebar. The composer uses the [form layout](../basics/console-pages.md#the-form-layout): words
per locale with counters and a live phone preview, the channels as chips, the criteria as fields
or JSON with the live count, A/B words, templates, the send time in a date field, and the actions
in a sticky footer. Mount the endpoints with `consoleRoutes(app, { extensions: [broadcastsConsole] })`. Pass the pages to `ConsoleApp`:

```tsx
<ConsoleApp pages={[...genericPages(), ...broadcastsPages]} />
```

## Testing {#testing}

`@launchwrighthq/broadcasts/testing` exports `makeWords`, `fakeGroups` and `fakeTranslator`. The
words rules need no database, so they have a small test:

```ts
import { pickMessage } from '@launchwrighthq/broadcasts';
import { makeWords } from '@launchwrighthq/broadcasts/testing';
import { describe, expect, it } from 'vitest';

describe('season announcement words', () => {
  const words = makeWords({ en: 'Season 3 is here', de: 'Staffel 3 ist da' });

  it('gives a reader of de-AT the German message', () => {
    expect(pickMessage(words, 'de-AT')).toEqual({ locale: 'de', message: { text: 'Staffel 3 ist da' } });
  });

  it('gives a reader of an unknown language the fallback', () => {
    expect(pickMessage(words, 'fr').locale).toBe('en');
  });
});
```

`makeWords` makes the first locale the fallback. `fakeGroups(tests, assign)` gives fixed A/B groups
that you bind as `BROADCAST_GROUPS`, and `fakeTranslator()` records each call and prefixes the text
with the target locale. A test of a full send boots `db`, `queue`, `rbac`, `auth`, `notify` and
`broadcasts` on PGlite with a `FakeChannel`, and runs the jobs with `worker.runOnce()`, as
[Notifications](notifications.md#testing) shows. The campaign tests of the module show that setup,
including the check that a paused campaign resumes after a restart without a duplicate delivery.

The write methods of `CampaignService` and `Templates` (`create`, `update`, `remove`, `send`,
`pause`, `resume`, `cancel`) take an optional `{ tx }` and then run in the transaction of the
caller. See [Joining a Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module broadcasts](../reference/modules/broadcasts.md): every config key, export and table.
- [Notifications](notifications.md): the channels, the delivery rows and the open tracking route.
- [Queues](queues.md): the jobs that expand and send a campaign.
- [Scheduling](scheduling.md): the cron of the start and repair jobs.
