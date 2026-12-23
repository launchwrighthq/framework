# broadcasts

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/broadcasts` sends one message to an audience on any `notify` channel. An operator
writes the words per locale, picks the channels and the audience criteria, and sends now or at a
later time. The operator can pause and resume a campaign, also after a restart, and reads sent,
failed, opened and converted counts per campaign and per A/B group. The module is TS
only.
It replaces the `broadcast` submodule of `telegram`.

## What it gives

| Import | Runs in | Content |
|---|---|---|
| `@launchwrighthq/broadcasts` | server | `broadcastsProvider`, `broadcastsRoutes(app)`, the tables, `CampaignService` (token `BROADCASTS`), `AudienceRegistry`, `defineCriterion` and `defineScope` (token `BROADCAST_CRITERIA`), `MarkupRegistry` and `defineMarkupToken` (token `BROADCAST_MARKUP`), `PageStepRegistry` and `definePageStep` (token `BROADCAST_PAGE_STEPS`), `Templates` (token `BROADCAST_TEMPLATES`), the tokens `BROADCAST_GROUPS` and `BROADCAST_TRANSLATOR`, `broadcastsFoldHook`, the events `campaignCreated`, `campaignUpdated`, `campaignDeleted` and `campaignStateChanged` (`contracts/events/broadcasts.json`, emitted after each change commits), the jobs, the endpoints and the wire types |
| `@launchwrighthq/broadcasts/schema` | server | `campaigns`, `recipients`, `templates`, `broadcastsTables` |
| `@launchwrighthq/broadcasts/console` | server | `broadcastsConsole`: the endpoints under `/v1/console/broadcasts` |
| `@launchwrighthq/broadcasts/console/react` | browser | `broadcastsPages` (`/broadcasts` and `/broadcasts/:id`), `Composer`, `StatsDrawer`, `AudienceCount` |
| `@launchwrighthq/broadcasts/testing` | tests | `makeWords`, `fakeGroups`, `fakeTranslator` |

The provider needs `db`, `queue`, `rbac`, `auth`, `notify` and `api`. `abtests` and `llm` are
optional.

## Campaign

| State | Next state | Action |
|---|---|---|
| `draft` | `scheduled`, `sending`, `cancelled` | `send(tenantId, id, { at? })`, `cancel` |
| `scheduled` | `sending`, `cancelled` | job `broadcasts.start` when `send_at` comes, `cancel` |
| `sending` | `paused`, `done`, `cancelled` | `pause`, the last page and no pending row, `cancel` |
| `paused` | `sending`, `cancelled` | `resume`, `cancel` |

Only a `draft` or a `scheduled` campaign changes (`update`). A change of a `scheduled` campaign
moves it back to `draft` with no send time, so the changed words and audience go out only after a
holder of `broadcasts.send` sends them again. `sendAt` of `CampaignInput` is the planned time of a
draft. It starts nothing: `send` without `at` still sends now. A draft keeps it through an update,
null clears it, and an update of a `scheduled` campaign may give a new one. Only a `draft` or a `cancelled`
campaign is deleted (`remove`). Another action gives 409 `broadcasts.campaign.state`. An unknown id
or a campaign of another tenant gives 404 `broadcasts.campaign.unknown`.

## Sending

A send is a chain of `broadcasts.expand` jobs, one per page of `broadcasts.pageSize` people.

1. The job reads the people after the campaign cursor (`auth_users` in id order) that the
   criteria give.
2. It picks the A/B group of each person and the message of their locale.
3. In one transaction it writes the delivery rows through `notify.campaigns.enqueue`, one row per
   recipient address in `notify_deliveries` (`source` `broadcast:<id>`, `campaign_id`), the rows of
   `broadcasts_recipients`, the writes of the page steps, the new cursor and the job of the next
   page.
4. A job whose cursor is not the cursor of the campaign writes nothing. A paused campaign writes
   nothing either. So a second job of one page, or a job after a restart, sends nothing twice. The
   unique index of `notify_deliveries` on source, user, channel and address is the last guard.

The `notify.deliver` jobs send the rows. A channel driver with `limits.perSecond` gets the rows of
a page spaced by `1000 / perSecond` ms, and the next page starts after the last row of the page.
The `telegram` channel gives 29 per second. A campaign row reaches the `telegram` channel with
`bulk: true`, so a 429 pauses the whole bot in `TELEGRAM_SENDER` (the rate gate of `telegram`).

`pause` holds the pending rows (`notify.campaigns.hold`). `resume` puts them back in the queue and
queues the page after the cursor. `cancel` ends the pending rows as `failed` with reason
`broadcasts.cancelled`; the stats count them as `cancelled`. Job `broadcasts.resume` is the repair
pass: it queues a page job that is overdue by `staleMs` again, puts back the rows whose job a queue
lost, and marks a campaign `done` after its last page when no row of it is pending.

### Page steps

A page step is product code in the transaction of each page, such as a grant for each reader:

```ts
app.get(BROADCAST_PAGE_STEPS).register(
  definePageStep({ key: 'grants', run: ({ tx, campaign, recipients }) => grants.add(tx, campaign.id, recipients.map((r) => r.userId)) }),
);
```

`recipients` holds `userId`, `locale`, `group` and `reached` of each person that the page added. A
person whose recipient row exists already, as after two accounts became one, is not in it. The steps
run in the order of `register`, once per committed page that added a person. An error of a step rolls the page back, and the
queue runs the job again. The transaction holds the lock of the campaign row, so a step makes no
network call. A second step of one key throws `broadcasts.step.exists`.

## Audience

The criteria are a JSON object, for example `{ "locales": ["de"], "lastSeen": { "maxDays": 30 } }`.
Each criterion gives one SQL condition on `auth_users`, so the live count and each page read one
predicate. The audience holds the `active` users of the campaign tenant.

| Criterion | Value | Keeps |
|---|---|---|
| `locales` | locale tags | a user whose locale or its language is in the list |
| `channels` | channel names | a user that one of the channels can reach: `in-app` always, `email` with an address, `webpush` and `expo` with a subscription, `telegram` with a Telegram identity |
| `signupAge` | `{ minDays?, maxDays? }` | a user who signed up between the two ages |
| `lastSeen` | `{ minDays?, maxDays? }` | a user last seen between the two ages; `minDays` keeps a user never seen |
| `tenants` | tenant ids | the users of these tenants; only a campaign of the platform tenant (`DEFAULT_TENANT_ID`) may name another tenant (400 `broadcasts.audience.tenant`) |
| `roles` | role slugs | a user who holds one of the roles |

A product adds its own criterion and the reach of its own channel:

```ts
app.get(BROADCAST_CRITERIA).register(
  defineCriterion({ key: 'paid', label: 'Paid once', schema: z.boolean(), where: (v) => sql`${users.id} in (select user_id from orders)` }),
);
app.get(BROADCAST_CRITERIA).reach('sms', () => sql`${users.id} in (select user_id from phones)`);
```

An unknown criterion gives 400 `broadcasts.audience.unknown`, a bad value 400
`broadcasts.audience.invalid`.

`where` of a criterion or a scope may give a promise, for a condition that needs a read first. The
live count and each page ask it again. `AudienceRegistry.condition(spec, tenantId, now)` gives the
whole condition. The synchronous `where` of the registry throws `broadcasts.audience.async` for such
an audience.

### Scope

A module limits the audience of its own campaigns with a scope, such as "the users of one
partner". The scope condition joins every criterion, so no criterion reaches a person outside it.
Server code sets it in `audience.scope`; the API routes and the console take no scope.

```ts
app.get(BROADCAST_CRITERIA).scope(
  defineScope({ key: 'team', label: 'One team', schema: z.object({ team: z.uuid() }), where: (v) => sql`${users.id} in (select user_id from team_members where team_id = ${v.team})`, live: async (v, { db }) => teamIsActive(db, v.team) }),
);
await campaigns.create(tenantId, { name, channels, words, audience: { criteria: {}, scope: { key: 'team', value: { team } } } });
```

- An unknown scope gives 400 `broadcasts.audience.scope`, a bad value 400 `broadcasts.audience.invalid`.
- `update` without a scope keeps the stored one. A new value of the same scope replaces it; a scope
  of another key, or a scope on a campaign that had none, gives 409 `broadcasts.scope.fixed`.
- Each page job asks `live` first. False cancels the campaign with `last_error`
  `broadcasts.scope.closed` (`SCOPE_CLOSED`), and its pending rows end as cancelled.

## Words, templates and translation

`words` is `{ fallback, byLocale }`: one message (`title?`, `text`, `html?`, `action?`, `image?`) per locale.
`image` is an `http:` or `https:` address. The `telegram` channel sends it as a photo with the text as
the caption, or as a large preview above the text when the text is over 1,024 characters or Telegram
refuses the picture. The row of every channel
carries it as `data.image`.
A reader gets the message of their locale, then of its language, then of the fallback locale. The
`action` link must be an `http:` or `https:` URL or a path such as `/a` (`isSafeLink` of `notify`).
It carries the open mark of the row, so the open beacon of `notify` counts the open.

The notify type of each row is `broadcasts.message`. A reader turns broadcasts off per channel with
it, and the `email` channel sends its unsubscribe link. With config `broadcasts.conversion`,
`notify.convert(userId, event)` counts a conversion of the newest row of the reader.

`Templates` keeps the channels and the words under a name, unique per tenant in any case (409
`broadcasts.template.exists`). With `llm`, `BROADCAST_TRANSLATOR` gives a draft of one message in
other locales: one chat call of task `broadcasts.translate`. The draft keeps the source link. A
project can bind its own translator.

## A/B groups

A campaign may name a test (`abtest`) and give words per group (`groupWords`). A group without
words gets the campaign words. `BROADCAST_GROUPS` gives the group of each person: the provider binds
it over the `ABTESTS` service of `abtests` when that package and its provider are in the app. The
group is the one that `groupOf` of `abtests` gives, the same as the launch answer: the split of the
person's tenant, the group of their first exposure, else the hash. A test that is off gives its
control group. Without the binding, a campaign that names a test gives 400
`broadcasts.abtest.unavailable`. An unknown test gives 400 `broadcasts.abtest.unknown`.

## Stats

`stats(tenantId, id)` gives the recipients, the recipients without an address (`unreached`), and
`sent`, `failed`, `pending`, `cancelled`, `opened` and `converted` for the campaign, per A/B group
and per channel.

## API routes

`broadcastsRoutes(app)` mounts these routes with `auth: ['session', 'api-key']`. The leaves are
the scopes of an API key.

| Id | Route | Leaf |
|---|---|---|
| `broadcasts.list` | `GET /v1/broadcasts?state&page&pageSize` (`limit` and `offset` are deprecated) | `broadcasts.read` |
| `broadcasts.create` | `POST /v1/broadcasts` (`sendAt` is the planned time) | `broadcasts.write` |
| `broadcasts.get` | `GET /v1/broadcasts/:id` | `broadcasts.read` |
| `broadcasts.update` | `PATCH /v1/broadcasts/:id` | `broadcasts.write` |
| `broadcasts.delete` | `DELETE /v1/broadcasts/:id` | `broadcasts.write` |
| `broadcasts.send` | `POST /v1/broadcasts/:id/send` with `{ at? }` | `broadcasts.send` |
| `broadcasts.pause`, `.resume`, `.cancel` | `POST /v1/broadcasts/:id/pause`, `/resume`, `/cancel` | `broadcasts.send` |
| `broadcasts.stats` | `GET /v1/broadcasts/:id/stats` | `broadcasts.read` |

Each write writes an `audit` row.

## Console

`broadcastsConsole` gives the same campaign endpoints under `/v1/console/broadcasts`, and:

| Endpoint | Leaf | Answer |
|---|---|---|
| `GET /broadcasts/options` | `broadcasts.read` | the criteria with the JSON Schema of each value, the channels, the states, and whether translation and A/B groups are on |
| `POST /broadcasts/audience/count` | `broadcasts.read` | `{ count }`: the live count of `{ criteria }` |
| `POST /broadcasts/translate` | `broadcasts.write` | `{ drafts }`; 501 `broadcasts.translate.unavailable` without a translator |
| `GET`, `POST /broadcasts/templates`, `PATCH`, `DELETE /broadcasts/templates/:id` | `broadcasts.read`, `broadcasts.templates.write` | the templates |

`broadcastsPages` holds `/broadcasts` (the campaign list with a stat strip of campaign figures,
state pills, pause, resume and cancel, and the stats drawer) and `/broadcasts/:id` (the composer;
`new` makes a campaign). The list is a tab of the top entry Notifications of the console. The
composer uses the form layout of `console`: the words per locale with a translation draft and a
character counter, a live `PhonePreview` of the message, the channels and the language as chip
pickers, the send time in a `DateField`, the criteria as fields or in a `JsonEditor` with the live
count, the A/B words, the templates, and the actions in a sticky footer. Pass the pages to
`ConsoleApp`: `pages={[...genericPages(), ...broadcastsPages]}`.

## Accounts

The provider adds `broadcastsFoldHook` (order 75) to `ACCOUNT_FOLD_HOOKS` of `db`. A merge
moves the `broadcasts_recipients` rows of the folded user to the kept user and keeps one row per
campaign. A second run moves nothing.

## Tables

| Table | Content |
|---|---|
| `broadcasts_campaigns` | `tenant_id`, `name`, `state`, `channels`, `audience`, `words`, `abtest`, `group_words`, `sender`, `send_at`, `started_at`, `paused_at`, `finished_at`, `cursor`, `expanded_at`, `next_at`, `recipient_count`, `queued_count`, `last_error`, `created_by` |
| `broadcasts_recipients` | `campaign_id` (cascade), `tenant_id`, `user_id`, `group_name`, `locale`, `reached`; unique `(campaign_id, user_id)` |
| `broadcasts_templates` | `tenant_id`, `name`, `name_key` (lower case, unique per tenant), `channels`, `words`, `created_by` |

The delivery rows are in `notify_deliveries` (`campaign_id`). A project runs
`lw db diff broadcasts` and `lw db migrate`.

## Config keys

Section `broadcasts`:

| Key | Default | Meaning |
|---|---|---|
| `channels` | `['in-app']` | The notify channels that a campaign may use. Each needs a notify driver. |
| `pageSize` | `500` | The people per page job. |
| `pageLeadMs` | `2000` | The next page job runs this long before the last row of the page is due. |
| `staleMs` | `600000` | The repair pass queues a page job or a row again after this long. |
| `cron` | `* * * * *` | The schedule of jobs `broadcasts.start` and `broadcasts.resume`. |
| `conversion` | none | `{ event, withinHours }`: the event that counts as a conversion of a campaign row. |
| `routes.prefix`, `routes.disable`, `routes.replace` | none | Move, turn off or replace the API routes by id. |

## Product code

Audience criteria, channel reach, link kinds, the values of markup tokens and media cards stay in
the product.

## Markup tokens and the sender

A product registers each markup token with the values of one page of readers:

```ts
app.get(BROADCAST_MARKUP).register(defineMarkupToken({ key: 'firstName', label: 'First name', example: 'Ada', values: ({ db, userIds }) => firstNames(db, userIds) }));
```

A page job replaces each registered `{key}` in the title, the text, the HTML body (escaped) and the
button label, with one `values` call per token and page. A reader without a value gets `fallback`,
else the empty text. An unknown `{key}` stays as written, and the link never changes.
`MarkupRegistry.example(message)` gives the preview. A second token of one key throws
`broadcasts.markup.exists`.

`sender` of `CampaignInput` names the sender of the rows, such as one bot of a channel with many.
Each row carries it as `data.sender`; a channel without senders ignores it.

## User data

`broadcasts_recipients` keys rows by `user_id` and holds the campaign, the group and the
locale, and no personal column. The address of each send is in `notify_deliveries`, which the
`notify` hook wipes. `created_by` of a campaign or a template is the id of an operator.

## Tests

```bash
pnpm --filter @launchwrighthq/broadcasts typecheck
pnpm lw-test broadcasts
```

- The Broadcasts check is in `ts/tests/unit/services/campaigns.test.mts`: a
  paused campaign resumes after a restart (a second app on the same PGlite folder) without a
  duplicate delivery. The same file checks the pages, the words per locale and per group, the
  schedule, the cancel and the stats.
- `ts/tests/unit/services/audience.test.mts` checks each core criterion, a product criterion and
  the refusals.
- `ts/tests/unit/services/audience-scope.test.mts` checks that a scope joins every criterion,
  stays through an update, stops a send when it closes, and that each row carries the sender.
- `ts/tests/unit/services/page-steps.test.mts` checks that a step runs once per page and that its
  error rolls the page back.
- `ts/tests/unit/services/markup.test.mts` checks the values per reader, the escaped HTML body and
  the preview.
- `ts/tests/unit/services/fold-hook.test.mts` runs the fold hook with `foldTwice` of
  `@launchwrighthq/db/testing` and in a merge of `auth`.
- `ts/tests/unit/http/campaigns.test.mts` checks the API routes with API key scopes.
- `ts/tests/unit/console/` checks the console endpoints and, in jsdom, the two pages.

## Links

- Reference: [broadcasts](../../docs/site/reference/modules/broadcasts.md).
- Guide: [Broadcasts](../../docs/site/digging-deeper/broadcasts.md).
