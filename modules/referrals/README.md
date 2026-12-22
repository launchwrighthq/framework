# referrals

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/referrals` runs a friend referral program in a Launchwright project. Each user
has one permanent link. A capture adapter reads a referral from an arrival into the visitor row,
first touch wins. When `auth` creates the user, the module writes one claim in that same
transaction. Fraud signals hold a claim, a qualifier confirms it, and an operator rejects or
releases it. Confirmed claims form a network of the depth that the project sets. A share source,
such as a payment, gives each earner up the network a reward at the rate of its level. The module
is TS only and has no product words: a product registers its own adapters, signals, qualifiers,
reward kinds and share sources.

| Part | Exports |
|---|---|
| Links | token `REFERRAL_LINKS` (`LinkService`): `existing`, `getOrCreate`, `createPartnerLink`, `resolve`, `hold`, `moveOwner`; `mintToken`, `tokenPattern` |
| Capture | token `REFERRAL_CAPTURE` (`CaptureService`): `parse`, `capture`, `held`; registries `CAPTURE_ADAPTERS`, `CAPTURE_HOOKS`; `webAdapter`, `telegramAdapter`, `botAdapter`, `landingAdapter`, `parseStartPayload` |
| Claims | token `REFERRAL_CLAIMS` (`ClaimService`): `claim`, `claimNewUser`, `confirm`, `reject`, `release`, `get`, `ofInvitee`, `sweep`; `referralsClaimHook`; `ClaimConfirmation`: `sweep`, `confirmAll`; `canMove`, `assertMove` |
| Signals | registry `FRAUD_SIGNALS`; `freshAccountSignal`, `linkedAccountSignal` |
| Qualifiers | registry `QUALIFIERS`; `signedInQualifier` |
| Registries | `NamedRegistry`: a second entry of one name throws `referrals.<what>.duplicate` |
| Network | token `REFERRAL_NETWORK` (`NetworkService`): `upline`, `pendingAbove`, `hold`, `earners`, `downline`, `levels`; `linkedUsers` |
| Rewards | tokens `REFERRAL_REWARDS` (`RewardService`: `accrue`, `cancelSource`, `reduceSource`, `holdSource`, `releaseSource`, `cancelThroughClaim`, `cancelEarner`, `moveSourceUser`), `REWARD_FOLDER` (`RewardFolder`), `REWARD_CLAIMS` (`RewardClaimService`), `REWARD_READER` (`RewardReader`), `REFERRAL_RATES` (`RateService`); registries `REWARD_KINDS`, `SHARE_SOURCES`; `moneyRewardKind`, `paymentShareSource`; `referralsFoldHook`, `AccountClaims` |
| Invite counters | `InviteCounterService` |
| People | `PeopleView`; token `PERSON_PHOTOS` (`PersonPhotos`), which a product binds |
| Events | `referralClaimed`, `referralConfirmed`, `referralRejected`, `rewardEarned` (`contracts/events/referrals.json`) |
| Tables | `links`, `claims`, `rewards`, `sourceReversals`, `rewardTotals`, `rewardClaims`, `rateHistory`, `inviteCounters`, `referralsTables`; also `@launchwrighthq/referrals/schema` |
| Jobs | `referrals.sweep` (`sweepJob`); the fold task `referrals.fold` (`foldTask`) |
| Routes | `referralsRoutes` under `/v1/referrals` |
| Client | `@launchwrighthq/referrals/client`: `createReferralsClient`, `captureReferral`, `arrivalOf`, `shareLinks`; `@launchwrighthq/referrals/client/react`: `useInvite`, `useReferrals`, `useReferralTree`, `useReferralPerson`, `useRewards`, `useClaimRewards` |
| Console | `@launchwrighthq/referrals/console` (`referralsConsole`), `@launchwrighthq/referrals/console/react` (`REFERRALS_PAGES`) |
| Testing | `@launchwrighthq/referrals/testing`: `makeLink`, `insertLink`, `makeClaim`, `insertClaim`, `insertChain` |
| Provider | `referralsProvider`, config schema `referralsConfig`, `assertNetwork`, leaves `referrals.read`, `referrals.write` |

The provider needs `db`, `queue`, `rbac` and `auth`.

## Links

- A token is the prefix of `referrals.link.prefix` (default `r_`) and 10 base62 characters. It
  fits the `start` and `startapp` parameters of Telegram.
- `getOrCreate(tenantId, userId)` gives the one link of kind `user` of a user. Two calls that race
  get one row: a partial unique index on `owner_id` where `kind = 'user'` and `folded_at is null`
  refuses a second one.
- `existing(tenantId, userId)` reads only, so a read route never makes a link.
- `createPartnerLink(tenantId, { ownerId, partnerLinkId })` makes a link of kind `partner` for a
  link of another module, such as `partners`. Its claims carry `partner_link_id`.
  `removePartnerLink(tenantId, partnerLinkId)` deletes it again; the claims keep their token.

## Capture

`capture(tenantId, visitorId, arrival)` writes the referral into `auth.visitors.referral` with one
UPDATE that needs `referral IS NULL` and no user, so the first touch wins. A token with no link is
not captured. The answer is `captured`, `none`, `unknown_link` or `taken`.

| Adapter | Arrival | Grammar |
|---|---|---|
| `web` | `{ kind: 'web', url }` | `?ref=<token>[&click_id=<click>][&landing=<id>&variant=<v>][&hold=<id>]`; `ref` may be `c<code>__<token>`, and `c` is the short name of `click_id`. Other query keys go to `params`. |
| `telegram` | `{ kind: 'telegram', startParam }` | `<token>` or `c<code>__<token>`, then the groups `ce_` (click id), `p_` and `pe_` (a parameter), `l_` (landing), `h_` (offer hold) and `c_` (a raw click id, last), split by `__` |
| `bot` | `{ kind: 'bot', text }` | `/start <payload>` with the Telegram grammar |
| `landing` | `{ kind: 'landing', token, landingId, variant?, language?, clickId?, params? }` | The fields of a landing visit, with `params` as the text of a query |

`src/services/link-params.mts` holds the one rule for the name and the value of a parameter and for the
click id (1 to 1,024 characters). `src/services/start-payload.mts` reads and writes a start payload, 512
characters for `startapp` and 64 for `start`. Both files run in a browser, and the `client` entry
exports them. `POST /v1/referrals/capture` answers `{ outcome, target }`: `target` is the item that the
link opens, or null. The module of the link binds `LINK_DETAILS` for the target and the parameter table.

`referralStartFeature(referralStartDeps(app), { bots })` of the subpath `telegram` answers `/start <token>`
in the product's own bot with a button that opens the Mini App with the same payload.

`referrals.capture.<adapter>` turns a framework adapter off. A product registers an adapter in
`CAPTURE_ADAPTERS`, and an arrival names it by `kind`.

The held referral also names `linkKind`, the kind of the link of its token, so the Partner rule of
`audience` reads no table. After each arrival with a known link, first touch or not, each hook of
`CAPTURE_HOOKS` runs with the link, the held referral and the outcome. `partners` adds the click of a
partner link there. A capture hook, a fraud signal, a qualifier and a payout writer run as the
tenant that they get, so their queries on tenant tables need no `asTenant`.

## Claims

The provider adds a hook to `USER_CREATED_HOOKS` of `auth`. A sign-in that creates a user runs it
in the transaction of the user row, with the visitor of the sign-up. That is the visitor of the
request, or the one that asked for the email code, the magic link or the Telegram handoff when the
request holds no referral. The hook reads the referral of the visitor and calls `claim`. A failed claim
rolls the new user back.

| Refusal | When | Row |
|---|---|---|
| `unknown_link` | No link has the token. | none |
| `not_new_user` | The caller did not create the invitee in this transaction. | none |
| `self_referral` | The link belongs to the invitee. | none |
| `already_claimed` | The invitee has a claim (UNIQUE `invitee_id`). | none |

A claim with a fired fraud signal starts `held`, else `pending`. The claim keeps the click id,
the params (a partner link code goes to `params.link_code`), the landing, the variant and the
language of the arrival. For a link with a parameter table, the claim keeps the enabled rows and the
vendor click ids only, and `params_missing` lists the required rows that came empty.

| State | Entered by | Leaves to |
|---|---|---|
| `pending` | A claim with no fired signal, or `release` of a held claim. | `confirmed` (`confirm`, the sweep); `rejected` (`reject`) |
| `confirmed` | The qualifier of a user link, or `confirm` from the module of a partner link. | `rejected` (`reject`) |
| `held` | A fired fraud signal. | `pending` (`release`); `rejected` (`reject`) |
| `rejected` | `reject` with a reason, or an account merge (reason `merged`). | none |

Any other move gives 409 `referrals.claim.transition`. `reject` without a reason gives 400
`referrals.claim.reason`, and an unknown claim 404 `referrals.claim.unknown`.

A rejection of a confirmed claim cancels each unclaimed reward that came through it, at every level,
in the same transaction. The earners are the inviter and everyone above it. The payers are the
invitee and everyone below it.

## Signals and qualifiers

| Signal | Fires when |
|---|---|
| `fresh_account` | The invitee's identity of `signals.freshAccount.provider` has a numeric subject above `signals.freshAccount.idAbove`. Off at 0, the default. |
| `linked_account` | The invitee and the inviter share a device key, or an IP that at most `signals.linkedIpMaxAccounts` accounts use. `signals.linkedAccount: false` turns it off. |

The qualifier `signed_in` holds when the invitee has a session of its own. Job `referrals.sweep`
runs on `referrals.sweepCron` (every minute). The scheduler of `queue` dispatches each slot from
one leader. The sweep asks the qualifier of `referrals.qualifier` about each pending claim of a
user link inside the claim window, and confirms each one that qualifies. The window is
`referrals.claimWindow` days. It counts from the claim, and again from the release of a held claim.

`RewardService.accrue` does not wait for the sweep. It first asks the qualifier about each pending
claim above the payer, nearest first, in the transaction of the payment. A purchase in the first
minute after the sign-up therefore earns. A claim that does not qualify stays pending and earns
nothing from that payment, also when it confirms later.

## Network and rewards

- The network walks confirmed claims up from a user, at most `network.depth` levels. `earners`
  skips a partner (unless `network.partnersEarn`), a merged account, and an account that shares a
  device key or an IP with the payer (the rule of the `linked_account` signal). A skipped ancestor
  keeps its level.
- The app routes show a friend whose claim is held or rejected as pending, in the lists and in each
  count. The answer does not give a review away. A claim that a merge rejected does not show.
- A reward kind names its unit, its scale (a stored amount holds 10^scale parts of one unit) and
  an optional payout writer. The framework kind `money` (minor units of `rewards.currency`) has no
  payout writer, so it cannot be claimed. A product registers a kind with one in `REWARD_KINDS`.
- A share source names the kinds it gives. The framework source `payment` reads the events
  `payments.settled`, `payments.refunded` and `payments.disputed` by name. A payment of a user gives
  its amount as the base of `money`. A product registers a source in `SHARE_SOURCES` and calls
  `RewardService.accrue`.
- `accrue` writes one row per earner and kind: `floor(base × rate(level) / 10000)`, with the rates
  in force at the time of the fact. A replay of one source writes nothing. A source user that a merge
  closed counts as the kept account.
- The fold task `referrals.fold` runs every `rewards.foldEveryMs` under a leader lock. It is the
  only writer of `earned`, `cancelled` and `held` in the totals.
- `RewardClaimService.claim(tenantId, userId, key)` pays the whole units of each kind with a payout
  writer, in one transaction. A key used before gives the first claim back. A refund or a dispute
  that no fold has read yet already lowers what the claim pays.
- `RateService.set` appends a row to `rate_history`. Without a row, the config rates apply. A row
  from another depth keeps its rates: a level that it lacks takes the config rate.
- A money value of an answer (`valueMinor`) adds the rewards whose value is in `rewards.currency`,
  less what refunds took. A reward in another currency adds nothing.

### Money that goes back

| Call of `RewardService` | Payment event | Rewards of the source |
|---|---|---|
| `cancelSource` | Full refund, lost dispute | Cancelled. |
| `reduceSource` | Partial refund | Each reward loses the same part. The rest rounds down. |
| `holdSource` | Dispute opened | Cannot be claimed. |
| `releaseSource` | Dispute won | Free again, when no other dispute is open. |

The table `source_reversals` stores each change, also when the source has no reward yet. The result
is therefore the same in every order of the events. A claimed amount stays paid: a change takes no
more than what the earner has still to claim. The totals have no link from a claim to a reward, so a
refund of a reward that was claimed can lower a newer unclaimed one of the same kind.

The interval task `referrals.recover` replays the payments that miss a reward or a row of this
table, because their event got lost. Boot adds it when the app runs `payments`, else it logs
`referrals.payments.absent`. Payments from before a merge of their user give no reward here
(`claims.recover_from`). One payment that fails does not stop the others: the run then throws
`referrals.recovery.failed`.

### Account merges

The fold hook runs in the transaction of its merge step:

| Row of the closed account | Result |
|---|---|
| The claim that brought it | Moves to the kept account. Of two claims, the earliest live one stays. The other becomes `rejected` with the reason `merged`. |
| The claims of its friends | Name the kept account as the inviter. |
| A claim between the two accounts | Becomes `rejected` with the reason `merged`. |
| Its invite link | Still resolves, to the kept account. It is the shown link only when the kept account had none. |
| Its unclaimed rewards | Cancelled. |
| The rewards that others earned from it | Stay, and name the kept account as their source. |
| Its invite counters | Are added to the kept account. |

## App routes

| Route | Id | Answer |
|---|---|---|
| `POST /v1/referrals/capture` | `referrals.capture` | Records the referral of an arrival for the visitor cookie. Guests; 30 a minute per address. |
| `GET /v1/referrals/invite` | `referrals.invite` | The token, the share URLs, the offer that the claim of the user stores (`{ kind, label, fields }` or null), level 1 joined and waiting, the counters. |
| `POST /v1/referrals/invite/opened`, `/shared` | `referrals.invite.opened`, `referrals.invite.shared` | The counters. Policy `referrals.invite`, 100 an hour per user. |
| `GET /v1/referrals/rates` | `referrals.rates` | The rates in force, level 1 first. Guests; 60 a minute per address. |
| `GET /v1/referrals?depth=&cursor=` | `referrals.list` | 20 people of one level (default 1), or of every level with `depth=all`. Each has its parent, its photo, and what the caller earned from it. |
| `GET /v1/referrals/tree?people=` | `referrals.tree` | Each level with its rate, people, pending people and earnings. `people=1` adds up to 50,000 people in columns. Policy `referrals.tree`, 600 an hour. |
| `GET /v1/referrals/people/:id` | `referrals.person` | One person by claim id, 404 outside the network of the caller. |
| `GET /v1/referrals/rewards?cursor=` | `referrals.rewards` | Totals by kind with what a claim pays now (`payable`), one money value, and the reward history with names. |
| `POST /v1/referrals/rewards/claim` | `referrals.rewards.claim` | Pays with the retry key `{ key }`. Policy `referrals.claim`, 10 a minute. |

Every route except capture and rates needs a session. A `ratelimit` policy of the same name replaces
the built-in rate.

`auth` stores no photo, so `photoUrl` is null until a product binds `PERSON_PHOTOS`. Its method
`urls(tenantId, userIds)` gives the photo URL of each user that has one.

## Console

`referralsConsole` adds these endpoints under `/v1/console/referrals`: `GET /claims`,
`POST /claims/:id/release`, `POST /claims/:id/reject`, `GET /rates`, `GET /rates/history`,
`PUT /rates` and `GET /network/:userId`. A read needs `referrals.read`, a write
`referrals.write`, and each write adds an audit row. `REFERRALS_PAGES` is the Referrals page, the
first tab of the top entry Growth, with the tabs Claims, Rates and Network.

## Config keys

Section `referrals`:

| Key | Default | Meaning |
|---|---|---|
| `capture.web`, `capture.telegram`, `capture.bot`, `capture.landing` | `true` | Each framework capture adapter. |
| `claimWindow` | `30` | Days after a claim, or after its release, in which its qualifier can confirm it. |
| `qualifier` | `signed_in` | The qualifier of user links. Boot fails with `referrals.qualifier` for an unknown one. |
| `sweepCron` | `* * * * *` | The cron of job `referrals.sweep`. Null: not scheduled. |
| `network.depth` | `1` | The levels of the network that earn. |
| `network.rates` | `[1000]` | One rate in basis points per level. Boot fails with `referrals.network.rates` when the count differs from `depth`. |
| `network.partnersEarn` | `false` | A partner earns in the friend network. |
| `link.prefix` | `r_` | The start of every token: a lower case letter, up to 6 letters or digits, and `_`. |
| `signals.freshAccount.provider` | `telegram` | The identity provider of `fresh_account`. |
| `signals.freshAccount.idAbove` | `0` | The subject above which an account is fresh. 0 is off. |
| `signals.linkedAccount` | `true` | The `linked_account` signal. |
| `signals.linkedIpMaxAccounts` | `10` | The most accounts on one IP that still link two of them. 1: an IP links nobody. A shared device key always links. |
| `rewards.currency` | `USD` | The currency of `money` and of the `payment` source. |
| `rewards.foldEveryMs` | `2000` | The period of the fold task. Null: off. |
| `rewards.recoverEveryMs` | `60000` | The period of the task `referrals.recover`. Null: off. |
| `rewards.recoverLookbackMs` | 2 days | How far back the recovery reads the changes of payments. |
| `share.path` | `/` | The path of the web share URL. |
| `share.bot` | `null` | The bot username of the Mini App and bot share URLs. Null: no Telegram URLs. |
| `share.app` | `null` | The short name of the Mini App of `share.bot`. Null: the main Mini App. |

## User data

Every table of the module keys rows by user id and holds no personal column.

## Tests

```bash
pnpm lw-test modules/referrals     # PGlite with auth for unit tests, Postgres for integration
```
