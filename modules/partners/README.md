# partners

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/partners` runs a partner program in a Launchwright project. A partner is an
organisation with one owner and members. Each member holds a set of leaves of the partner console,
and the owner holds every leaf. The partner console is the `console` module built a second time for
the console kind `partner`, on its own host. People sign in only by one-time links. An operator
manages the partners in the operator console and in the bot, and can open a partner console as its
owner ("Log in as"). A partner shares links, and the module records the facts of the users who
arrive through them, checks the goals of the partner, writes an append-only ledger under the payout
terms of the partner, and pays through payout requests on the queue of `approvals`. A partner sends
its facts to its trackers as signed postbacks and to four ad networks through pixel drivers, and
reads its data through the partner API, with keys, OAuth and an MCP server. The module has
no product words: a product registers its content targets, offers, goal conditions, funnels, user
columns and payment labels, and the leaves of its own partner pages.

| Part | Exports |
|---|---|
| Partners | token `PARTNERS` (`PartnerService`): `create`, `get`, `bySlug`, `require`, `page`, `ofUser`, `setActive`, `rename`, `setOwner`, `remove`, `people`; `SLUG`, `PARTNER_NAME_MAX`, `PARTNER_KIND` |
| Members | token `PARTNER_MEMBERS` (`MemberService`): `list`, `live`, `add`, `setPermissions`, `remove`; `OWNER_ROW` |
| Leaves | token `PARTNER_LEAVES` (`PartnerLeafRegistry`): the 21 framework leaves `PARTNER_LEAF_NAMES` and the product leaves |
| Sign-in | token `PARTNER_SIGN_IN` (`PartnerSignIn`): `forUser`, `welcome`, `invite`, `operatorLink`, `loginAs`; `PARTNER_LINKS`, `PARTNER_LINK_KINDS`, `LOGIN_AS_IDLE_MS` |
| Access | `partnerResolver` (the principal resolver of the kind), `partnerFeatures`, `LOGIN_AS_LEAF`; token `PARTNER_ACCESS_HOOKS` (`AccessHookRegistry`) |
| Accounts | token `PARTNER_ACCOUNTS` (`AccountResolver`): `resolve`, `telegramUser`; `telegramHandle` |
| Links | token `PARTNER_TRACKING_LINKS` (`PartnerLinkService`): `create`, `update`, `archive`, `restore`, `purge`, `list`, `get`; `LINKS_MAX`; `copiedAddress`, `LANDING_PAGE_PATH`. It binds `LINK_DETAILS` of `referrals`: the target and the parameter table of a link |
| Facts and goals | tokens `PARTNER_FACTS` (`FactService`), `PARTNER_FACT_HOOKS` (`FactHooks`), `PARTNER_GOALS` (`GoalService`), `GOAL_EVALUATOR` (`GoalEvaluator`), `PARTNER_FUNNELS`, `PARTNER_USERS`, `PARTNER_PAYMENTS`; `FRAMEWORK_FACT_KINDS`, `FRAMEWORK_GOAL_CONDITIONS`, `LINK_FUNNEL` |
| Registries | `CONTENT_TARGETS`, `OFFER_KINDS`, `GOAL_CONDITIONS`, `FACT_KINDS`, `FUNNELS`, `USER_COLUMNS`, `PAYMENT_LABELS`, `USAGE_COUNTERS`, `FACT_HOOKS`, `GOAL_GUARDS`; `registerPartnerSource` for the Partner source of `audience` |
| Money | tokens `PARTNER_TERMS` (`TermsService`), `PARTNER_LEDGER` (`LedgerService`), `PARTNER_PAYOUTS` (`PayoutService`), `PARTNER_RAILS` (`RailRegistry`), `PARTNER_REQUEST_KINDS`, `PARTNER_REQUEST_QUEUE`, `PARTNER_ATTRIBUTION`, `PARTNER_PAYMENT_FEED`; `paymentHandlers`, `runLedger`, `moneyConfig` |
| Integrations | tokens `PARTNER_INTEGRATIONS` (`IntegrationService`), `PARTNER_POSTBACKS` (`PostbackService`), `PARTNER_DELIVERIES` (`DeliveryService`), `PARTNER_BROWSER_IDS` (`BrowserIdService`), `PARTNER_TAGS` (`TagService`); ports `POSTBACK_TRANSPORT`, `CREDENTIAL_BOX`, `DELIVERY_QUEUE`, `PIXEL_DRIVERS`, `PIXEL_IDENTITY`; jobs `partners.deliver` (`deliverJob`) and `partners.deliveries.retention` (a cron schedule); task `RECONCILE_TASK`; `INTEGRATIONS_MAX`, `POSTBACKS_MAX`, `POSTBACK_FIELDS`, `TAGS_MAX`, `TAGS_PER_ROW_MAX` |
| Pixel drivers | kind `partners.pixel`: `FakePixel`, `MetaCapiPixel` (`meta-capi`), `TiktokEventsPixel` (`tiktok-events`), `GoogleDataManagerPixel` (`google-data-manager`), `Ga4MeasurementPixel` (`ga4-measurement`); the contract suite `pixelContract` in `@launchwrighthq/partners/testing` |
| Custom bots | tokens `PARTNER_BOTS` (`BotService`), `PARTNER_BOT_LEASES` (`BotLeaseService`), `PARTNER_BOT_LINKS` (`BotLinkService`), `PARTNER_BOT_ATTRIBUTION` (`BotAttributionService`), `PARTNER_BOT_REVIEW`, `PARTNER_BOTS_CONFIG`; ports `PARTNER_BOT_MANAGER` (`BotManagerPort`, built by `managerPort`) and `PARTNER_BOT_ART` (`BotArtStore`); request kinds `BOT_KIND` and `BOT_UPDATE_KIND`; `partnerLeaseOwner`, `PARTNER_LEASE_KIND`, `ACTIVATION_STEPS`, `BOTS_MAX`, `botsConfig` |
| Broadcasts | tokens `PARTNER_BROADCASTS` (`PartnerBroadcastService`), `PARTNER_BROADCAST_REQUESTS` (`BroadcastRequests`), `PARTNER_BROADCAST_TEMPLATES`; registries `BROADCAST_DESTINATIONS`, `BROADCAST_ART_SOURCES`; port `PARTNER_BROADCAST_PORTS`; request kind `BROADCAST_KIND`; `setBroadcastTerms`, `BROADCAST_CHANNELS`, `BROADCASTS_PER_DAY`, `PARTNER_SCOPE_KEY` |
| Partner API | `@launchwrighthq/partners/api`: `partnerApiProvider`, `partnerApiRoutes(app)`, `mountApiTwins`; tokens `PARTNER_API`, `PARTNER_API_KEYS`, `PARTNER_API_ACCESS`, `PARTNER_OAUTH`, `PARTNER_OAUTH_APPS`, `PARTNER_API_CONFIRMATIONS`, `PARTNER_API_ENTRIES`, `PARTNER_MCP_PROMPTS`; `apiEntry`, `API_GROUPS`, `COST_CLASSES`, `API_LIMITS`, `API_KEYS_MAX` |
| Events | `partnerCreated`, `partnerStateChanged`, `memberAdded`, `memberRemoved` (`contracts/events/partners.json`) |
| Tables | `partners`, `members`, `termsHistory`, `ledger`, `payouts`, `links`, `facts` (table `partners_events`), `goals`, `integrations`, `integrationLinks`, `integrationGoals`, `postbacks`, `deliveries`, `deliveryAttempts`, `deliveryPauses`, `browserIds`, `tags`, `tagRows`, `partnerApiKeys`, `partnerApiConfirmations`, `partnerBots` (table `partners_bots`), `botLinks`, `botReaders`, `botTerms`, `partnerBroadcasts` (table `partners_broadcasts`), `partnerBroadcastTemplates`, `partnersTables`; also `@launchwrighthq/partners/schema`, with the migration SQL `LINK_ORPHANS_SQL` and `LINK_CODES_SQL` |
| Routes | `partnersRoutes` under `/v1/partners` |
| Partner console | `@launchwrighthq/partners/partner` (`partnerConsoleRoutes(app)`, `partnerKind`), `@launchwrighthq/partners/partner/react` (`PARTNER_PAGES`, `PARTNER_GROUPS`, `partnerConsoleProps`, `partnerPages`, `partnerWidgets`, `PartnerWidgetsContext`, `PARTNERS_CSS`, `PartnerBoard`, `PARTNER_WIDGETS`, the panels of each page, `OperatorPartnerScope`) |
| Operator console | `@launchwrighthq/partners/console` (`partnersConsole`), `@launchwrighthq/partners/console/react` (`PARTNERS_PAGES`, `PARTNERS_WIDGETS`, `partnerUserTab`, `NewPartnerDialog`, `TermsTab`) |
| Client | `@launchwrighthq/partners/client`: `createPartnersClient` (`me`, `consoleLink`, `pendingPixels`, `landingPage`), `partnerBotLaunch`, `doorWithHold`, `firePixels`, `browserIdsOf`, `postBrowserIds` |
| Bot | `@launchwrighthq/partners/telegram`: `partnersFeature`, `botDeps`, `addWizard`, `partnerBotsTelegram` (the custom bots on the managed bot manager), `BOT_OWNER_LEAF`, `readUsernamePage` |
| Provider | `partnersProvider` and `partnerApiProvider` (after it), config schema `partnersConfig`, operator leaves `partners.read`, `partners.write`, `partners.login_as`, `partners.broadcasts`, `partners.settlement`, `partners.bots` |

The provider needs `db`, `queue`, `rbac`, `audit`, `cache`, `auth`, `console`, `referrals` and
`approvals`. An app without one of them fails at boot with `kernel.provider.missing`. With
`audience` installed, boot adds the Partner source of the audience rules. With `webhooks`
installed, boot binds the postback transport to its outbound attempt, and with `secrets`, the
credential box to its sealed box. Without them, a postback send or a pixel token write fails with
`partners.integration.peer`. With `broadcasts` installed, boot binds the broadcast ports and adds
the partner scope to its criteria. Without it, the broadcast routes answer 501
`partners.broadcasts.unavailable`. `partnerApiProvider` needs `partners` and `api`.

Each callback of a product entry that gets a `tenantId` runs as that tenant: offers, goal
conditions, content targets, asset sources, columns, labels, counters, fact hooks, goal guards,
access hooks and the broadcast art and destinations. Its queries on tenant tables need no `asTenant`.

## Links

- The kind of a link picks its addresses. A direct link opens the app, a landing link has the one
  address `/l/<slug>`, and a bot link opens the bot of the partner. `POST /links` and
  `PATCH /links/:id` take the placement of a landing link in `landing`, and save both or none.
- Each row of the parameter table has `name`, `from`, `enabled` and `required`. The click and the
  claim keep the parameters of the enabled rows only, and always the click ids of the ad networks. A
  parameter with no enabled row is dropped, `utm_source` too. A required one that came empty goes
  into `params_missing` of the claim. A new link has the one row `click_id`.
- `copiedAddress(face, params)` puts `{name}` in the place of each enabled parameter. A Mini App
  address holds 512 characters after `startapp`. A bot chat address holds 64 after `start`, so it
  takes the click id alone.
- The capture and the bot launch answer the `target` of the link (`kind`, `key`, `position`), or null
  when the product no longer has the item.
- A purge refuses a link with a fact or a claim, and the default link of a bot (409
  `partners.link.bot_default`). It deletes the placement and the rows that name the link in one
  transaction. `last_link_code` of the partner keeps a purged code from a second use.

## Facts, goals and money

- A visit through a partner link writes `link.clicked` (the capture hook of `referrals`). A sign-up
  with a claim through a partner link writes `user.registered` (a user-created hook of `auth`).
  `payments.settled` writes `user.paid` and `user.paid_first`. A full `payments.refunded` or a lost
  `payments.disputed` writes `user.refunded` once per payment, and `auth.user_active` writes
  `user.returning`, and `FactHooks.content` writes the content facts of the product. A fact is
  written once per kind, user and subject.
- A goal holds one condition of `GOAL_CONDITIONS`. When it holds for a user, the evaluator writes
  `goal.<number>` and locks the goal. A goal on payments needs `payments.read` to make and to see.
  The interval task `partners.goals` sweeps the facts of the
  last 10 minutes every minute, under its leader lock.
- The terms of a partner are dated versions. A ledger line uses the version in force when the
  payment or the goal happened. `payments.settled` writes a `share` line of the price less the fee.
  A refund writes a `refund` line of the same part of the share, a lost dispute one of the rest, and
  a goal fact a `cpa` line. An open dispute holds the lines of its payment out of the balance.
  Unique keys stop a second line of one fact.
- A payment in another currency converts at the rate of its day (`PARTNER_LEDGER_RATES`, the `FX`
  service of `payments` by default). Without a rate it waits in `partners_unearned`.
- The interval task `partners.ledger` pays the payments that got a rate. It then reads
  `PARTNER_PAYMENT_FEED`, which boot binds when the app runs `payments`, and writes the lines, the
  refunds and the disputes that an event missed.
- `lw partners repair [--tenant <id>] [--payment <id>] [--move] [--pay --confirm]` lists the rows of
  closed accounts and the past payments that earned nothing. `--move` moves the rows, and
  `--pay --confirm` adds the lines. Only `--payment` pays a payment older than a merge of its user.
- A payout request takes the whole available balance. It writes the payout, a negative
  `settlement` line and the request `partners.payout` of `APPROVALS` in one transaction. Approve
  records the transaction hash of the rail. Reject writes a `settlement_return` line once.
- A link offer goes to a new user once, under the lock of the partner row. A house partner, the
  offers switch off (`offersEnabled`), the lifetime cap (`offersMax`), the cap per 24 hours
  (`offersPerDay`) or the limit of the link refuses it. A null cap is no cap. The operator sets
  them on the Offers card of the Terms tab (`offers`, `offersMax`, `offersPerDay` of
  `PUT /partners/:slug/terms`, audit action `partners.terms.offers`).

## Integrations and deliveries

- An integration has the type `postbacks`, `meta`, `tiktok`, `google` or `test`, a name of 1 to
  40 characters, all links or chosen links, goals and tags. A partner has 20 integrations at most,
  and a postbacks integration 10 postbacks. A goal that is the only goal of a live integration
  cannot be removed (409 `partners.goal.needed`). `POST /integrations` takes `postbacks` and writes the
  integration with all of them or nothing.
- A postbacks integration has one signing secret (`lwpb_` and 32 random bytes), shown once and
  stored sealed with the AAD `partners.integrations:<id>`. Rotate gives a new one. A postback is a
  `GET` or a `POST` to a public `https` address on port 443 (400 `partners.postback.port`), for all events or chosen ones. A parameter takes
  a field of the fact (`POSTBACK_FIELDS`), a fixed value, a value per event or a link parameter.
  A tracker placeholder such as `{CLICKID}` in the address takes the field too.
- A pixel integration holds the vendor ids and an event map: one vendor event per fact kind, on or
  off, and where the row is sent: `server`, `app` or `both` (`pageview` is always `app`). The
  server sends the rows of `server` and `both`. For GA4 it sends only `purchase` of a `both` row,
  because GA4 keeps the second copy of another event. A row of `app` fires in the browser through
  `pendingPixels()` and `firePixels`, on the vendor tags that the app loads. The
  vendor events and the default map come from `GET /integrations`. Its token is sealed as the
  secret is. The drivers call the vendor through
  `providerRequest`, keep the first 4 KB of the answer, and remove each credential from the log.
- A fact writes one delivery per active postback that sends its kind, and one per pixel
  integration, when the integration covers the link of the fact and the terms of the partner allow
  the kind. The terms allow a goal of the partner always, a kind of the Fact kinds of the Terms tab
  (`partners.factKinds`; null allows every kind), and a payment kind only with the payments switch
  on as well. A delivery of a kind that the terms withdraw later closes at its next attempt. The
  fact hook writes the deliveries and their jobs in the transaction of the fact. A receiver that
  takes `user.paid_first` and `user.paid` gets only the first one for the first payment of a user.
- The job `partners.deliver` takes a delivery by a lease, so a second job sends nothing. At most 4
  deliveries of one partner run at once over all replicas. A
  postback goes through `attemptDelivery` of `webhooks`: `Lw-Signature` over the body of a `POST`
  or the query of a `GET`. A delivery has 8 attempts with a backoff from 30 s to 6 h. A 429 pauses
  every delivery of the partner; a 429 with `Retry-After` uses no attempt, for 72 hours after the
  first attempt at most. An attempt that throws uses one. A Google delivery repeats only the call
  that failed (`delivered_to`).
- Each attempt keeps the request without a credential, the answer headers and the first 4 KB of
  the body. Send again queues a closed or failed delivery once more. A test send writes a test
  delivery, 10 an hour per integration.
- The interval task `partners.deliveries.reconcile` runs every 60 s under its leader lock: it
  writes the paid facts that an event missed, through `PARTNER_PAYMENT_FEED`, and queues again
  each due delivery whose job is older than 10 minutes. The cron job
  `partners.deliveries.retention` runs each day at 03:40 UTC. It clears the attempt bodies after 30
  days and deletes the browser ids of a guest after 90 days.
- `partners.browser_ids` holds the cookies and the click ids of Meta, TikTok and Google per visitor.
  The default `PIXEL_IDENTITY` gives them with the hash of the verified email, and with the address
  and the browser of the newest device. Bind `PIXEL_IDENTITY` to send less.
- Tags sit on links and integrations, 20 per row and 200 per partner, with names of 32
  characters at most. Delete counts the rows of each kind. The answers of `GET /links` and
  `GET /integrations` carry the tags of each row, and `GET /links?tag=<name>` gives the links of
  one tag. A link purge deletes its tags.
- Each write writes an audit row: `partners.integration.*`, `partners.postback.*`,
  `partners.tag.*` and `partners.delivery.resend`. An audit row names the host of a postback, never
  its address. A write through the partner API records the channel `api-key`, through MCP (a key
  or an OAuth token) `mcp`, and in a console session `session`.

## Campaigns

- A campaign is the paid traffic of a partner on its links over UTC days, in the tables
  `partners.campaigns`, `partners.campaign_spend_days`, `partners.campaign_links` and
  `partners.campaign_ads`. `PARTNER_CAMPAIGNS` (`CampaignService`) writes them: `create`,
  `update`, `archive` (final), `preview`, `saveSpend`, and for the ad tooling of a product
  `createImported` and `putNetworkDays`. Each write is audited as `partners.campaign.*`.
- A manual campaign spends one figure evenly over its days, or a figure per day, in a currency of
  `FX_CURRENCIES`. Amounts are minor units as decimal digits, so 18 decimals of ETH fit. A link
  sits in no two campaigns whose days overlap; the write checks it under the partner row lock.
- Each spend day stores USD cents, its amount and currency, the rate as its source quoted it, and
  the day of that rate. The conversion goes through `CAMPAIGN_RATES`: a day with no rate takes the
  nearest earlier day, and a day with no earlier rate refuses the write with 422
  `partners.campaign.no_rate`. Only USD converts without rates. Boot binds `CAMPAIGN_RATES` to
  `FX` of `payments` when that module is installed and no provider bound it.
- Before a preview or a write, the service calls `backfillGaps` of the rates for the past days
  without a stored rate, from 7 days before the first spend day (`RATE_LOOKBACK_DAYS`) to the last.
  The shared cache keeps one call per span for an hour. A day that no source quotes still takes the
  nearest earlier day.
- A campaign of the routes has `source` (`manual` or `imported`), `network` (the ad network of an
  imported campaign, else null) and `spendDays`: each stored day of a daily campaign in minor units
  of its typed currency, so the edit dialog shows the stored days.
- The partner switch `campaigns` (column `campaigns_enabled`, on for a new partner) holds the
  Campaigns pages, the campaign twin routes, the campaign widgets and the Campaigns group of the
  partner API. Off, they answer 404 to the partner and still answer the operator.
  `PARTNER_TERMS.setCampaigns` sets it and audits `partners.terms.campaigns`.
- A lead of a manual campaign is a claim through one of its links on one of its days. A lead of an
  imported campaign is a claim whose click id is the ad id of one of its ads, else a claim through
  the link of an ad. Rejected claims do not count.
- The figures: spend, leads, paying, CPL, CAC, return, LTV, profit, ROI and ROAS, to date, in a
  range and over the period before; the operator also gets our net and our ROAS. The campaign
  page adds the funnels with the spend per step, spend against earned with the payback day, LTV by
  lead age, leads and CPL per day, the figures by link and the network counts.
- The spend import reads a network export in the browser (Meta, TikTok, Snapchat, Google Ads,
  ExoClick, PropellerAds, any CSV, TSV, XLSX or XLS file with a column mapping, or up to three
  screenshots through OCR). `POST /campaigns/preview` converts and places each day and writes
  nothing; Save sends the ticked days to `PUT /campaigns/:id/spend`.

## Domains

- Config `partners.domains` turns the part on. `driver` is `cloudflare` or `fake` (default), with
  its block of the same name, `syncEveryMs` (default 300 000) and `reserved` hosts. Unset, no
  link has a domain and the Domains page and its routes do not exist.
- The driver kind `partners.domains` (`drivers/domains/contract.mts`) sets up a hostname step by
  step: `pending_zone` or `pending_cname`, `pending_cert`, then `live`, or `failed` with the last
  error of the provider. A partner hostname (`cname`) is a custom hostname of the SaaS zone of
  Cloudflare; a domain of ours (`zone`, null partner) is a zone of the account with a proxied
  record and a Worker route. Each step adopts what the provider holds, so a step can run twice.
- `partners.domains` holds one row per hostname, unique across tenants; `partners.domain_links`
  holds the domain of a link. A partner holds `max_domains` of its row, else 5.
- `PARTNER_DOMAINS` (`DomainService`): `add`, `addZone`, `check`, `remove` (409
  `partners.domain.in_use` while a live link uses it) and `sync`. The sync job
  `partners.domains.sync` runs under its leader lock and skips a row that a check holds.
- A link write takes `domain`: a domain id, `auto` for the least used live domain of ours, or null
  for the address of the app. A link names only a live domain that is ours or the partner's own
  (400 `partners.domain.unusable`).
- An app serves three paths on each link domain: `/l/<slug>` (the landing page), `/go/*` (the hop
  routes) and `/v1/landing/*` (the data, the steps and the offer of the landing page).
- A direct link with a domain puts its addresses on that host: the web face is `https://<host>/go/<token>`,
  and the Mini App and the bot chat also get `/go/<token>/app` and `/go/<token>/chat`. The link
  views carry `domain` (`id`, `hostname`, `state`). The hop routes `partners.link.hop` and
  `partners.link.hop.face` of `landingRoutes` answer 302 to the app or to Telegram with the click
  id and the parameters that the link keeps, and 404 on a host that is not the app and not a domain of the link.

## Landings

- A landing is a page of one content item, drawn by a template from a page document per
  generation. The product registers its templates in `LANDING_TEMPLATES` and one asset source per
  content target kind in `ASSET_SOURCES`; the framework template is `generic` (hero, offer, proof,
  questions, closing). An asset source gives the title, the description, the images, the clips,
  short texts and marks of an item, and for the builder its parts with their text by second and
  the renderer templates of a cut.
- `partners.landings` holds the page in work and the live page, so a new generation reaches no
  link before it publishes. A private landing of a partner publishes at once. A public landing,
  "Ask to make public" and a new generation of a public landing open a `partners.landing` request
  in the queue of `approvals`, which the operator leaf `landings.write` decides.
- A landing link has one placement (`partners.landing_placements`): an 8-character slug, the doors
  of its buttons, the offer delay, the hours of a held offer, the language and 1 to 4 variants
  whose weights add up to 100. A visitor keeps the variant of the SHA-256 of placement and visitor
  id. `partners.landing_events` holds one row per placement, visitor and step, so a replayed step
  writes nothing; `partners.landing_holds` holds the offer of a visitor.
- A landing link grants its offer at the sign-up only through a hold that was claimed and has not
  ended (`LandingHoldService.claimedBy`). The visitor may claim it as a guest before the sign-up, or
  the user may claim it signed in. The grant then names the user on the hold. Each button carries the
  signed hold (the query key `hold` or the payload group `h_`), because a sign-up in Telegram or on
  another host has no visitor cookie of the page. `LandingView` adds it, and `doorWithHold(cta, hold)`
  does so for an app that draws its own button. One hold gives one grant.
- The landing page route captures the arrival of the visitor with the landing and the variant. The
  web door carries them as the query keys `landing` and `variant`, and the Telegram door as the
  payload group `l_<landing id as 32 hex><variant>`. The claim keeps both, so the `landing` funnel
  (visitors, tapped, registered, paid) counts each variant.
- An operator sets the landing access of a partner on the Terms tab: the doors that its landing
  links may open (`web`, `pwa`, `telegram`) and the builder templates that it may take (null: every
  template). `partners.landing_access` holds one row per partner; a partner without a row has every
  door and every template. `PUT /terms` takes `landingDoors` and `landingTemplates`.
- `landingRoutes` serves the page under `/v1/landing` to guests: `GET /:slug` (the page JSON; `query` takes the query of the page address),
  `GET /preview?t=` (a signed token of 30 minutes), `POST /:slug/event`, `POST /:slug/offer/hold`,
  `POST /offer/claim`, and `POST /goal-prompt` with a session. `landingPage` of `client` and
  `useLanding` and `LandingView` of `client/react` read and draw it.
- The landing builder is AI only. It needs a model (`llm`, bound as `BUILDER_MODEL`) and, for the
  cuts, `renderer` (`BUILDER_CUTTER`); with no model, a partner picks from the gallery and cannot
  build. The partner switch `landingBuilder` and the daily generations of the partner gate it. A
  generation has 6 runs (`moments`, `cut`, `words`, `translate`), each a job `partners.builder.run`
  with an idempotency key, its tokens and its cost. The tables are `partners.landing_builds`,
  `partners.landing_build_runs` and `partners.landing_files`.
- Config `partners.landings.builder` sets the runs of one generation, the generations per UTC day
  of a partner whose terms name none, the languages of every page, and how often the sweep
  `partners.builder.sweep` fails a run whose worker went silent. The sweep is a task of
  `INTERVALS` under its leader lock, so one replica runs it.

## Realtime

- The Realtime page and the operator Realtime tab show the users of a partner online now, the
  users per minute of the last 30 minutes, the users by country, by source (link kind, channel,
  link, campaign) and Content now. The page reads `GET /realtime?bot` again every 15 seconds.
- A user counts for a partner through a claim on one of its links that is not rejected. The bot
  filter narrows the figures to every link of one bot. One answer per partner and filter stays in
  the shared cache for 15 seconds.
- The figures read `REALTIME_PRESENCE`. Boot binds it to `presence` of `analytics` when that module
  is installed. Without it, the answer has `available: false` and the page says "Realtime is off".
- The product registers one provider per content kind in `CONTENT_NOW`: a `name`, a `label` and
  `now({ db, tenantId, users })`, which gives the items (`key`, `title`, `art`, `count`) that the
  online users are on. Each user carries the meta of its last presence beat. A duplicate name throws
  `partners.content_now.duplicate`.
- The Overview catalogue has three realtime widgets with no range: Users online now, Users by
  source and Content now (`REALTIME_WIDGETS`).

## The partner API

- `partnerApiProvider` reads one catalogue of entries (`PARTNER_API_ENTRIES`) and makes the routes
  under `/v1/partner`, the MCP tools of the partner host, the reference in Markdown and OpenAPI,
  and the operator tools `partner_<tool>` under `/v1/console/partner-api/:slug`. The groups are
  Account, Links, Stats, Content, Campaigns, Landings, Users, Payments and payouts, Events and
  deliveries, Goals, Integrations and postbacks, Tags, Broadcasts, Realtime, Bots, Domains and
  Requests. Broadcasts, Realtime, Bots and Domains are there only when their service is bound.
  Realtime has one entry, `GET /v1/partner/realtime` (`bot`, tool `realtime_get`, leaf
  `overview.read`), on the handler of the Realtime page. A product adds its Content entries and its MCP
  prompts (`PARTNER_MCP_PROMPTS`). Each route has an example request and answer in the reference
  and in OpenAPI: the example of its entry, else one built from its input and output schemas.
- A key is `lwp_` and 32 random bytes; the table keeps its SHA-256. A partner has 10 live keys, each
  `read` or `write`, and a key acts with the live leaves of its creator. The door answers 401 to an
  unknown key or a partner with the API switch off, 403 to an inactive partner, 404 to a read key
  on a write route, and 429 with `retry-after`. On the host of another tenant, a key or a token
  gets 403 `api.key.tenant`. An accepted call sets `TENANT_SCOPE` and the ambient tenant.
- Each partner has one hourly bucket per cost class: 50 000 `light`, 2 000 `heavy` and 300
  `write`, with overrides on the partner row. A write takes an `Idempotency-Key` of 8 to 128
  characters, and the first answer stays 24 h. The payout request is two steps with a one-time
  code of 10 minutes.
- OAuth is a second issuer of `api` with the scopes `partner.read` and `partner.write`, PKCE
  S256, client metadata documents, codes of 60 s, access tokens of 1 h and refresh tokens of 30
  days. The register, token and consent routes are under `/v1/partner-console/oauth`. On the
  partner host, `/mcp` takes an OAuth token first, then a key.
- A consent decision writes the audit row `partners.oauth_app.allow` or `partners.oauth_app.deny`,
  and the end of a connected app `partners.oauth_app.revoke`. The row names the actor, the
  partner, the client id and name, the access and the person, and never a token. A key create,
  rotation and revocation write `partners.api_key.create`, `.rotate` and `.revoke`.
- The API switch is on the API and apps page. A person with `integrations.write` and an operator
  turn it on and off (`PUT /api-access`); only an operator sets the limits. With it off, every key
  and every OAuth token gets 401 `partners.api.off` on `/v1/partner` and on `/mcp`, and the page
  still lists the keys and the apps to revoke.
- With `partners.host` set, the partner host answers the partner console routes, `/auth/console/partner`
  and the partner API under `/v1/partner`, and nothing else. `/mcp` and the OAuth metadata answer
  on the partner host and on the operator console host, each with the server of its host.
- A person who opens `/oauth/authorize` signed out sees the signed-out screen. After a new sign-in
  link, for example from `/partner_login`, the partner console opens the consent screen again with
  the same request: the console keeps the page for 15 minutes and accepts only a path of the
  partner console.
- A member removal or a new owner revokes the keys and the apps of that person. A partner removal
  revokes every key. Switching a partner off keeps its keys and ends its apps.

## Custom bots

A partner asks for a bot of its own: a name (3 to 64 characters), a suggested username, a welcome
text and button, the art and a note. The request is a `partners.bot` request on the queue of
`approvals`, under the operator leaf `partners.bots` and the partner leaf `links.write`. After the
approval, the bot is `approved` and waits for a Telegram bot. Each partner bot is the owner of a
lease of the managed bot manager of `telegram`: owner kind `partner`, owner id the row id.

An operator opens the creation link in Telegram (`POST /partner-bots/:id/creating`), and the
manager matches the new bot to the lease. Or the operator assigns a bot of the pool. Activation
runs the steps `token`, `webhook`, `profile`, `commands`, `menu`, `link` and `activate`. The link
step makes the default bot link once, and the activate step makes the partner bot `active`, both in
the lease transaction. An edit of a live bot is a `partners.bot_update` request with the whole new
face.

A bot link is a link of kind `bot` with a row in `partners_bot_links`. The first `/start` of a
reader writes a row in `partners_bot_readers` and the fact `bot.started`, once per reader and bot.
The first start payload that names a bot link wins. A Mini App launch through the bot
(`PARTNER_BOT_ATTRIBUTION.launch`) takes that link, else the default link, for the referral capture.
After the reader has an app user, a launch captures nothing.

The bot request kind keeps its request open after the approval: the approval runs `apply` and
records the reviewer, and the request stays `pending` until the lease activates. A second review
gets 409 `approvals.held.conflict`. The `activated` hook of the lease closes the request in the
lease transaction. The operator sheet offers no Reject on an approved bot, and a rejection through the
queue gets 409 `partners.bot.moved`.

The guest route `POST /v1/partners/bot-launch` of `partnerBotLaunchRoutes()` (subpath `telegram`)
checks the Ed25519 signature of the Telegram `initData` for the bot id, so it needs no bot token. It
captures the link on the visitor in the same request and answers `{ outcome, target }`. In the Mini
App, `partnerBotLaunch()` of `client` reads `?bot`, `?startapp` and the `initData` and posts the
launch. Await it before the `initData` sign-in. Call it again after the sign-in, so the `bot.started`
fact of the reader gets its app user.

The lease owner registers the `profile` step: the bot name, the custom welcome as the
description (512 characters at most) and the short description (120), and the welcome art as the
profile photo. `BotAvatarSource` (`PARTNER_BOT_AVATAR`, which `partnerBotsTelegram` binds) reads
the bytes: a brand art or the automatic card from its https address through the fetch of the
option `fetch` (else `TELEGRAM_FETCH`, else the global fetch), and an upload through `get` of
`PARTNER_BOT_ART`. Telegram takes a static profile photo only as a JPEG, so with the optional peer
`renderer` installed, `squareJpeg` turns each picture into a square JPEG of 640 by 640 pixels that
keeps the centre. Without `renderer`, a picture goes as it is, and `telegram` skips one that is not
a JPEG. The photo is read when the step runs. A photo that cannot be read (for example an upload
that storage lost, `partners.bot.art_missing`), that is not a JPEG, or that Telegram refuses fails
no step: the bot goes live, the lease steps keep the scrubbed error in `photo`, and the sheet of
the operator Bots page shows "Photo not set: <reason>". The next profile write tries again, and
clears the error when Telegram takes the photo. A bot without a picture gets `photo: null`, which
removes the photo. An operator edit and an approved bot
edit (an outbox listener on `approvals.request_approved`) call `refreshProfile` of the lease. The getMe sync copies a changed username to the row and writes `partners.bot.synced`.

The product fills `PARTNER_BRAND_ARTS` (`BrandArtRegistry`: a key, a title and an https image
address) and `setAutomatic(imageUrl)`, the picture of the automatic card. The request form offers
the arts as "Brand art 1" to "Brand art n", and `GET /bots/brand-arts` lists them; an unknown key
gets 400 `partners.bot.art`. The bot page adds the users per UTC day, the
paying people and the people who started their first content over all links of the bot.

A partner that goes off suspends its live bots, and on again lifts that suspension. A removed
partner deletes its bots and ends their leases. The app ties the bots to `telegram` with
`partnerBotsTelegram(app)` in `register()`, with config `telegram.managed.enabled`:

```ts
import { partnerBotsTelegram } from '@launchwrighthq/partners/telegram';

register(app) {
  if (app.has(PARTNERS)) partnerBotsTelegram(app);
}
```

It binds `PARTNER_BOT_MANAGER`, registers the lease owner `partner`, and allows a Telegram account
to own a managed bot when its app user holds `partners.bots`. Without the manager, the steps that
need Telegram answer 409 `partners.bot.no_manager`.

## Broadcasts

A partner writes a broadcast to its own users: a channel (`telegram` or `webpush`, also in config
`broadcasts.channels`), the words and translations, the art, a button to a destination of the
product or an address, an offer, the criteria of `broadcasts` that a partner may set, links of the
partner, a bot of the partner and a send time. Each broadcast is a draft campaign of `broadcasts`,
limited to the users of the partner by the scope `partners.partner`. The scope checks the
partner again at each page of the send, so a partner that goes off stops a send.

"Send for approval" files a `partners.broadcast` request, at most `broadcasts.perDay` per UTC day,
or the cap of the partner row. Approval sends the campaign. A broadcast through a bot sets the
lease of the bot as the sender of each row, and the `telegram` channel of `notify` sends through
that bot. The operator sets the broadcasts switch and the daily cap on the Terms tab.

`POST /broadcasts/art` gives an upload address and the public address of a picture under the key
prefix of the partner. It takes JPEG, PNG or WebP of 5 MB at most. The app binds the store
`PARTNER_BROADCAST_ART`, for example `storageBroadcastArt(driver, { publicBase })` over a storage
driver and the public base of its bucket. Without the store, the route answers 409
`partners.broadcast.no_storage` and the composer offers no upload.

## Partners and members

- A slug has 2 to 31 lower case letters, digits or `-`, and never changes. A live partner (status
  `active` or `inactive`) holds its slug and its owner; a removed one frees both.
- One person belongs to one partner, as the owner or as a live member. An advisory lock per account
  keeps a partner create and a member add of one account from both passing. A refusal is 409
  `partners.owner.taken` or `partners.member.taken`.
- A new partner gets the switches of config `partners.defaults.switches`.
- The owner holds every leaf, present and future. A member holds a stored set. A granter grants only
  leaves that it holds (403 `partners.leaf.not_grantable`); an edit may take away a leaf that the
  granter lacks.
- `setActive({ active: false })`, `remove` and `setOwner` end the console sessions and the live sign-in links of
  the people who lose the partner, in the same transaction. A member removal does the same for the
  member, and runs the access hooks: a module that keeps partner credentials, such as API keys or
  OAuth grants, adds a hook to `PARTNER_ACCESS_HOOKS` that revokes them.
- Each write writes an audit row: `partners.partner.create`, `.rename`, `.owner`, `.activate`,
  `.deactivate`, `.remove`, `partners.member.add`, `.permissions`, `.remove`.

## The partner console kind

`partnersProvider` registers the kind `partner` twice:

- In `auth`: the session audience `partner` with the cookie, idle time and absolute time of config
  `partners.session`, the host `partners.host`, the rates `partners.rates`, the principal resolver,
  and five link kinds.
- In `console`: the prefix `/partner-console`, the operator prefix `/console/partners`, every leaf
  of `PARTNER_LEAVES`, the switches as features, and the answer cache of the twin routes in `cache`.

| Link kind | Minted by | Life |
|---|---|---|
| `partner_login` | `/partner_login` in the bot, `POST /v1/partners/console-link` | 5 min |
| `partner_welcome` | `/partner_add` | 4 h |
| `partner_member_invite` | a member add | 4 h |
| `partner_operator_link` | the operator's "Sign-in link" (`partners.login_as`) | 4 h |
| `partner_login_as` | the operator's "Log in as" (`partners.login_as`) | 60 s; the session ends after 1 h idle |

An operator link is minted and audited (`partners.sign-in-link`, `partners.login-as`) in one
transaction, and the audit row holds no token. A member add writes the member row and its 4 h link
in one transaction too. The link is `https://<partners.host>/enter#t=<token>`. Without `partners.host`, a link has no
address. The resolver reads the partner and the member again on each request: an inactive partner,
a removed member, or a Log in as operator without `partners.login_as` gets a bare 401. A Log in as
session acts as the owner, names the operator as the actor of each write, and is not listed in the
sessions of the owner. It cannot allow an OAuth app (403 `partners.twin.read_only`).

## Routes

`partnersRoutes`, each with a session of the app audience, except `partners.pixels.ids`:

| Route id | Method | Path | Answer |
|---|---|---|---|
| `partners.console-link` | POST | `/v1/partners/console-link` | `{ url, expiresAt, slug, role }`; 404 `partners.partner.none` for a user of no active partner |
| `partners.me` | GET | `/v1/partners/me` | `{ partnerConsole, role, slug, name }` |
| `partners.pixels` | GET | `/v1/partners/pixels` | `{ pixels }`: the pixel integrations of the partner of the user, each with the events that no earlier call gave (`PARTNER_APP_PIXELS`) |
| `partners.pixels.ids` | POST | `/v1/partners/pixels/ids` | `{ stored: true }`: keeps the browser ids of the visitor (`fbp`, `fbc`, `ttp`, `ttclid`, `gclid`, `gbraid`, `wbraid`, `ga_client_id`). Guests too, 30 a minute per address, 4 KB at most |
| `partners.prompt` | GET | `/v1/partners/prompt` | `{ prompt }`: the goal prompt of the link of the user when it is due, else null (`PARTNER_PROMPTS`) |

`partnerConsoleRoutes(app)` gives three route tables. Call it after boot.

| Route | Member door | Operator door |
|---|---|---|
| `GET /members` | `members.read` | `partners.read` |
| `POST /members` `{ account, permissions }` | `members.write` | `partners.write` |
| `PUT /members/:id` `{ permissions }` | `members.write` | `partners.write` |
| `DELETE /members/:id` | `members.write` | `partners.write` |
| `GET /overview`, `GET /overview/bots`, `GET /realtime` (`bot`; also `GET /v1/partner/realtime` with a key) | `overview.read` | `partners.read` |
| `GET /links`, `/links/options`, `/links/:id` | `links.read` | `partners.read` |
| `GET /campaigns` (`range`, `archived`, `tag`), `/campaigns/:id` (`range`) (switch `campaigns`) | `campaigns.read` | `campaigns.read` |
| `POST /campaigns`, `PATCH /campaigns/:id`, `POST /campaigns/:id/archive`, `POST /campaigns/preview`, `PUT /campaigns/:id/spend` (switch `campaigns`) | `campaigns.write` | `partners.write` |
| `POST /links`, `PATCH` and `DELETE /links/:id`, `POST /links/:id/archive` and `/restore`, `GET /links/targets` | `links.write` | `partners.write` |
| `GET /goals`, `/goals/conditions` | `goals.read` | `partners.read` |
| `POST /goals`, `PATCH` and `DELETE /goals/:number` | `goals.write` | `partners.write` |
| `GET /events`, `/events/kinds` | `events.read` | `partners.read` |
| `GET /users`, `/users/:userId` | `users.read` | `partners.read` |
| `GET /payments` (switch `payments`) | `payments.read` | `partners.read` |
| `GET /settlements` | `settlements.read` | `partners.read` |
| `GET /settlements/quote`, `POST /settlements` | `settlements.write` | `partners.read`, read only |
| `POST /requests/:id/withdraw` | `settlements.write`, `links.write` or `broadcasts.write` | `partners.read`, read only |
| `GET /integrations`, `/integrations/:id` | `integrations.read` | `partners.read` |
| `POST /integrations`, `PATCH` and `DELETE /integrations/:id`, `POST /integrations/:id/rotate` and `/test`, `POST /integrations/:id/postbacks`, `PATCH` and `DELETE /integrations/postbacks/:postbackId`, `POST /integrations/postbacks/preview` | `integrations.write` | `partners.write` |
| `GET /deliveries`, `/deliveries/of-events`, `/deliveries/:id` | `integrations.read` | `partners.read` |
| `POST /deliveries/:id/resend` | `integrations.write` | `partners.write` |
| `GET /tags` | `integrations.read` | `partners.read` |
| `POST /tags`, `PUT /tags/rows`, `DELETE /tags/:id` | `integrations.write` | `partners.write` |
| `GET /bots`, `/bots/:id`, `/bots/:id/checklist`, `/bots/brand-arts` (switch `bots`) | `links.read` | `partners.read` |
| `POST /bots`, `GET /bots/username`, `POST /bots/art`, `PATCH` and `DELETE /bots/:id`, `POST /bots/:id/links` (switch `bots`) | `links.write` | `partners.bots` |
| `GET /bots/terms` | `links.read` | `partners.read` |
| `PUT /bots/terms` `{ enabled, maxBots }` | `links.write` | `partners.write` |
| `GET /broadcasts`, `/broadcasts/:id`, `/broadcasts/preview`, `/broadcasts/templates` (switch `broadcasts`) | `broadcasts.read` | `partners.read` |
| `POST /broadcasts`, `PATCH /broadcasts/:id`, `POST /broadcasts/:id/request` and `/cancel`, `GET /broadcasts/options`, `POST /broadcasts/audience` and `/translate`, `POST /broadcasts/art` (partner only), `POST` and `DELETE /broadcasts/templates` (switch `broadcasts`) | `broadcasts.write` | `partners.read`, read only |
| `GET /api-access`, `/api-keys`, `/apps`, `/api-docs`, `/api-docs/markdown`, `/api-docs/openapi` (with `partnerApiProvider`) | `integrations.read` | `partners.read` |
| `PUT /api-access` `{ enabled }`; the limits for an operator only | `integrations.write` | `partners.write` |
| `POST /api-keys`, `POST /api-keys/:id/rotate`, `DELETE /api-keys/:id`, `DELETE /apps/:id` | `integrations.write` | `partners.write`; an operator makes and rotates no key |
| `GET /landings`, `/landings/offered`, `/landings/:id`, `/landings/:id/creatives`, `/links/:id/landing`, `/links/:id/landing/funnel`, `/landings/builder` | `links.read` | `partners.read` |
| `PUT /links/:id/landing` | `links.write` | `partners.write` |
| `POST /landings/:id/publish`, `/landings/:id/retire` | `landings.write` | `landings.write` |
| `GET /landings/builds`, `/landings/builds/:id`; `POST /landings/builds`, `PATCH /landings/builds/:id`, `POST /landings/builds/:id/runs` and `/publish` (switch `landing-builder`) | `landings.write` | `partners.read` to read, `partners.write` to write |
| `GET /domains`; `POST /domains`, `POST /domains/:id/check`, `DELETE /domains/:id` (with `partners.domains`) | `domains.read`; `domains.write` to write | `partners.read`; `partners.write` to write |
| `GET /domains/options` (with `partners.domains`) | `links.read` or `links.write` | `partners.read` |

The member route is under `/v1/partner-console`, the operator route under
`/v1/console/partners/:slug`. A partner session also has `GET /me` (the `me` answer of the console
shell), `GET /sessions`, `POST /sessions/:id/sign-out`, `POST /sessions/sign-out-others`, and
`GET` and `PUT /preferences/:key` under `/v1/partner-console`, and the enter, session and sign-out
routes of `auth` under `/auth/console/partner`.

`partnerApiRoutes(app)` gives the partner API under `/v1/partner`, the operator tools under
`/v1/console/partner-api/:slug`, and the OAuth routes `partners.oauth.register`,
`partners.oauth.token`, `partners.oauth.consent.get` and `partners.oauth.consent.decide`. Keep the
table of `/v1/partner` (`app.get(PARTNER_API).table`) out of the operator catalogue of `api`.

`partnersConsole` adds to `consoleRoutes`:

| Route id | Method | Path | Leaf |
|---|---|---|---|
| `console.partners.list` | GET | `/v1/console/partners` | `partners.read` |
| `console.partners.create` | POST | `/v1/console/partners` | `partners.write` |
| `console.partners.get` | GET | `/v1/console/partners/:slug` | `partners.read` |
| `console.partners.update` | PATCH | `/v1/console/partners/:slug` | `partners.write` |
| `console.partners.owner` | PUT | `/v1/console/partners/:slug/owner` | `partners.write` and `partners.login_as` |
| `console.partners.active` | POST | `/v1/console/partners/:slug/active` | `partners.write` |
| `console.partners.remove` | DELETE | `/v1/console/partners/:slug` | `partners.write` |
| `console.partners.sign-in-link` | POST | `/v1/console/partners/:slug/sign-in-link` | `partners.login_as` |
| `console.partners.login-as` | POST | `/v1/console/partners/:slug/login-as` | `partners.login_as` |
| `console.partners.of-user` | GET | `/v1/console/partner-of/:userId` | `partners.read` |
| `console.partners.summary` | GET | `/v1/console/partners-summary` | `partners.read` |
| `console.partners.figures` | GET | `/v1/console/partners-figures`: new partners, claims, confirmed claims and earnings of the last 30 days and of the 30 days before, and the active partners now | `partners.read` |
| `console.partners.campaigns` | GET | `/v1/console/partners-campaigns` (`range`, `archived`), MCP tool `partners_campaigns` | `campaigns.read` |
| `console.partners.terms.get` | GET | `/v1/console/partners/:slug/terms` | `partners.read` |
| `console.partners.terms.put` | PUT | `/v1/console/partners/:slug/terms`, with `campaigns` for the campaigns switch, `broadcasts` and `broadcastsPerDay` for the broadcasts switch and the daily cap | `partners.write` |
| `console.partners.fact-kinds.put` | PUT | `/v1/console/partners/:slug/fact-kinds` `{ kinds }`, null for every kind | `partners.write` |
| `console.partners.wallet.put` | PUT | `/v1/console/partners/:slug/wallet` | `partners.settlement` |
| `console.partners.requests.list` | GET | `/v1/console/partner-requests` | `approvals.read` |
| `console.partners.requests.get` | GET | `/v1/console/partner-requests/:id` | `approvals.read` |
| `console.partners.requests.approve` | POST | `/v1/console/partner-requests/:id/approve` | `approvals.review` and the leaf of the kind |
| `console.partners.requests.reject` | POST | `/v1/console/partner-requests/:id/reject` | `approvals.review` and the leaf of the kind |
| `console.partners.bots.list`, `.pool`, `.get`, `.username` | GET | `/v1/console/partner-bots`, `/partner-bots/pool`, `/partner-bots/:id`, `/partner-bots/:id/username` | `partners.read` |
| `console.partners.bots.creating`, `.create`, `.cancel`, `.assign`, `.retry`, `.update`, `.delete` | POST, PATCH, DELETE | `/v1/console/partner-bots/:id/...` | `partners.bots` |

The list takes `state` (`live`, the default, `active`, `inactive`, `removed`, `all`), `q`, `page`
and `pageSize`. Each row gives the figures of the partner: `links` (the links that are not deleted),
`users` (the claims through its links that are not rejected, as on the Users tab), `integrations`
(the names of the active ones), `offers` (the labels of the offer kinds of its live links; empty for
a house partner or with the offers switch off), and `grossMinor` and `netMinor` in the partner
currency. Gross sums every `user.paid` fact of all time, the figure that the Payments page shows as
Net revenue. Net takes off the payments with a `user.refunded` fact. The list reads each figure
in one query for the whole page.

## Pages

- Partner console, custom bots and broadcasts: the Bots tab of Links with the request form and
  one bot page (counters, links, chat preview, the BotFather checklist; switch `bots`), and
  Broadcasts with the composer, the live count, the preview and the logs (`broadcasts.read`,
  switch `broadcasts`).
- Partner console, Realtime (`overview.read`): the users online now, per minute, on a map, by
  source and Content now. The operator sees the same panel (`RealtimePanel`) on the Realtime tab.
- Partner console sidebar: top entries in the groups `overview`, `grow`, `audience`, `money` and
  `setup` (`PARTNER_GROUPS`), each with an icon of its own: Overview, Realtime, Links (with tabs),
  Campaigns, Goals, Events, Users, Broadcasts, Payments, Settlements, Integrations (with tabs),
  Domains, Members and Settings (with tabs). The pages of an entry with tabs show as tabs under
  the title of the entry.
- Partner console: Overview (`overview.read`, a board of widgets with a range each, saved as
  the preference `partner.dashboard`, with the Campaigns and Campaign widgets and Payment totals
  with the refunded sum of the `user.refunded` facts), Links with one link page (a bot link adds the Bot card), Campaigns
  with one campaign page and the spend import (`campaigns.read`, switch `campaigns`), Goals, Events, Users, Payments (switch `payments`, with a Refunded tile),
  Settlements, Integrations with Deliveries, API and apps and API docs (`integrations.read`; API
  docs behind switch `api`, API and apps also with the switch off), the OAuth consent page `/oauth/authorize`, Members
  (`members.read`), Settings with General (language, time format, time zone,
  saved as the preference `partners.general`) and Sessions. Add `PARTNERS_CSS` in a
  `<style>` element. Build the bundle with
  `lw console build --kind partner` and `{ "partner": ["/partners/ts/src/partner/"] }` in
  `console-kinds.json`.
- The spend import reads CSV and TSV with no peer. XLSX and XLS need the optional peer `xlsx` from
  the SheetJS tarball (`^0.20.3`), and screenshots need `tesseract.js` (`^7.0.0`) and the
  `@tesseract.js-data/<lang>` packs (`^1.0.0`) in the console app. Without a peer, the upload step
  names the package to install. `spendImportAssets()` of `@launchwrighthq/partners/vite` serves
  the OCR worker, cores and language data under `/lw-ocr/` of the console origin in dev and emits
  them into the bundle; `SpendImportOcr` reads them there by default.
- Operator console: Partners, Partner requests and Partner bots are tabs of the top entry Growth
  (`nav.parent: 'growth'`). Partners opens with a stat strip of 30 days against the 30 days
  before (`GET /partners-figures`) and has New partner, and Partner requests (the payout queue) has
  a count badge of the pending requests (`navCount`). The pages draw no second title. The module also gives
  the summary widget `PARTNERS_WIDGETS`, and one partner with the active switch, a tab per partner
  page through the twin routes, Campaigns with one campaign through `?campaign=<id>`
  (operator leaf `campaigns.read`), Integrations with its four pages and the API switch, Terms
  with the Payouts card, the Fact kinds card, the Spend card (the campaigns switch), the Broadcasts
  card (the switch and the daily cap), the Offers card (the switch and the caps) and the Bots card
  (the switch and the cap), Bots and
  Broadcasts tabs through the twin routes, the operator page Partner bots (`/partner-bots`, the
  pool and the activation steps), and Settings (name, owner,
  sign-in link, Log in as, remove). `partnerUserTab` adds "Make partner" to the user page.
- Brand: a partner lives in the tenant of the operator console that creates it. With a tenant
  switch of more than one brand, the New partner dialog and the Settings tab show that brand
  (`useBrandName`). A partner does not move to another brand.

```tsx
<ConsoleApp {...partnerConsoleProps()} />
```

`partnerConsoleProps({ pages })` adds the product pages after the partner pages, and
`partnerWidgets(product)` the product widgets of `PartnerWidgetsContext` after the framework
widgets. A product page on a taken path throws `partners.page.duplicate`, and a product widget with
a taken id throws `partners.widget.duplicate`.

## Bot commands

```ts
app.get(TELEGRAM_FEATURES).add(partnersFeature(botDeps(app)));
```

| Command | Bot permission | Does |
|---|---|---|
| `/partners` | `partners.read` | Lists the live partners. |
| `/partner_add` | `partners.write` | A wizard of three screens: owner, slug, name. It ends in a welcome message with a 4 h sign-in link. |
| `/partner_remove <slug>` | `partners.write` | Asks with a button, then removes. |
| `/partner_on <slug>`, `/partner_off <slug>` | `partners.write` | Turns a partner on or off. |
| `/partner_status <slug>` | `partners.read` | The state, the owner and the members, also of a removed partner. |
| `/partner_login` | none | A 5 min link for an owner or a live member; nothing for anyone else. |

The bot permissions come from config `telegram.access`. The operator of a command is the app user
of the Telegram identity, else of the bot user row. The answers are plain text in English.

## Config keys

Section `partners`:

| Key | Default | Meaning |
|---|---|---|
| `host` | none | The host of the partner console. A host equal to `console.host` fails boot with `console.kind.host`. |
| `session.cookie` | `__Host-lw_partner` | The session cookie of the partner console. |
| `session.idleMs`, `session.absoluteMs` | 7 days, 30 days | The lifetimes of a partner session. |
| `rates.enter`, `rates.mint` | `20/15m`, `5/15m` | The enter rate per address and the mint rate per rate key. |
| `defaults.switches` | `campaigns` on, the rest off | `broadcasts`, `paymentsVisible`, `api`, `landingBuilder`, `bots`, `campaigns` of a new partner. |
| `money.minRequestMinor` | `5000` | The smallest payout request in minor units, when the terms name none. |
| `money.usualWaitHours` | `48` | The usual wait for a decision, on the Settlements page. |
| `money.ledgerEveryMs` | `60000` | How often the ledger job runs; `null` runs none. |
| `money.ledgerLookbackMs` | 2 days | How far back the ledger job reads payments. |
| `bots.maxBots` | `3` | The live bots of a partner whose terms name no cap. |
| `bots.artUploadTtlS` | `900` | The life in seconds of the upload address of a welcome art. |
| `broadcasts.perDay` | `2` | The broadcast requests of a partner per UTC day when its row names no cap. |
| `domains` | none | The domains driver: `driver` (`cloudflare` or `fake`), `cloudflare` (`apiToken`, `zoneId`, `accountId`, `workerScript`), `syncEveryMs`, `reserved`. Unset: no link domains. |
| `landings.builder.runsPerGeneration` | `6` | The done runs of one generation of the landing builder. |
| `landings.builder.generationsPerDay` | `5` | The generations per UTC day of a partner whose terms name none. |
| `landings.builder.locales` | `['en']` | The languages of every page. A words run writes the first; a translate run the rest. |
| `landings.builder.sweepEveryMs` | `60000` | How often the sweep fails a builder run whose lease ended. |
| `googleServiceAccount` | none | `{ client_email, private_key }` of the Google service account that sends Ads conversions, and no other field. Map env `PARTNERS_GOOGLE_SERVICE_ACCOUNT` (the key file JSON) with `googleServiceAccountOf`. Without it, the Ads half of a Google integration closes each delivery. |

Map the env key `PARTNERS_GOOGLE_SERVICE_ACCOUNT` to `partners.googleServiceAccount` in the
project config. `googleServiceAccountOf` keeps `client_email` and `private_key` of the key file,
gives undefined for an empty value, and refuses bad JSON with
`partners.config.google_service_account`. `lw new` writes this line into a new project config:

```ts
import { googleServiceAccountOf } from '@launchwrighthq/partners';

partners: { googleServiceAccount: googleServiceAccountOf(process.env['PARTNERS_GOOGLE_SERVICE_ACCOUNT']) },
```

## Tests

```bash
pnpm lw-test modules/partners
```

The unit tests run the services, the routes and the pages on PGlite and jsdom. A guard test fails
when a source file updates or deletes a ledger line. The integration tests race a member add and a
partner create of one account, two replicas that write one fact, and two replicas that take one
delivery or reconcile one lost job, on the test Postgres. The contract suite of the pixel kind runs
the fake and the four drivers, each real driver on a recorded HTTP fixture in
`fixtures/http/pixel/`. The contract suite of the domains kind runs the fake and the Cloudflare
driver on `fixtures/http/domains/cloudflare.json`, with and without the zone capability.
