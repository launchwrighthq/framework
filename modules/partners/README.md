# partners

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/partners` runs a partner program in a Launchwright project. A partner is an
organisation with one owner and members. Each member holds a set of leaves of the partner console,
and the owner holds every leaf. The partner console is the `console` module built a second time for
the console kind `partner`, on its own host. People sign in only by one-time links. An operator
manages the partners in the operator console and in the bot, and can open a partner console as its
owner ("Log in as"). The module has no product words: a product adds the leaves of its own partner
pages.

| Part | Exports |
|---|---|
| Partners | token `PARTNERS` (`PartnerService`): `create`, `get`, `bySlug`, `require`, `page`, `ofUser`, `setActive`, `rename`, `setOwner`, `remove`, `people`; `SLUG`, `PARTNER_NAME_MAX`, `PARTNER_KIND` |
| Members | token `PARTNER_MEMBERS` (`MemberService`): `list`, `live`, `add`, `setPermissions`, `remove`; `OWNER_ROW` |
| Leaves | token `PARTNER_LEAVES` (`PartnerLeafRegistry`): the 21 framework leaves `PARTNER_LEAF_NAMES` and the product leaves |
| Sign-in | token `PARTNER_SIGN_IN` (`PartnerSignIn`): `forUser`, `welcome`, `invite`, `operatorLink`, `loginAs`; `PARTNER_LINKS`, `PARTNER_LINK_KINDS`, `LOGIN_AS_IDLE_MS` |
| Access | `partnerResolver` (the principal resolver of the kind), `partnerFeatures`, `LOGIN_AS_LEAF`; token `PARTNER_ACCESS_HOOKS` (`AccessHookRegistry`) |
| Accounts | token `PARTNER_ACCOUNTS` (`AccountResolver`): `resolve`, `telegramUser`; `telegramHandle` |
| Events | `partnerCreated`, `partnerStateChanged`, `memberAdded`, `memberRemoved` (`contracts/events/partners.json`) |
| Tables | `partners`, `members`, `partnersTables`; also `@launchwrighthq/partners/schema` |
| Routes | `partnersRoutes` under `/v1/partners` |
| Partner console | `@launchwrighthq/partners/partner` (`partnerConsoleRoutes(app)`, `partnerKind`), `@launchwrighthq/partners/partner/react` (`PARTNER_PAGES`, `PARTNER_GROUPS`, `partnerConsoleProps`, `MembersPanel`, `OperatorPartnerScope`) |
| Operator console | `@launchwrighthq/partners/console` (`partnersConsole`), `@launchwrighthq/partners/console/react` (`PARTNERS_PAGES`, `partnerUserTab`, `NewPartnerDialog`) |
| Client | `@launchwrighthq/partners/client`: `createPartnersClient` (`me`, `consoleLink`) |
| Bot | `@launchwrighthq/partners/telegram`: `partnersFeature`, `botDeps`, `addWizard` |
| Provider | `partnersProvider`, config schema `partnersConfig`, operator leaves `partners.read`, `partners.write`, `partners.login_as`, `partners.broadcasts`, `partners.settlement`, `partners.bots` |

The provider needs `db`, `rbac`, `audit`, `cache`, `auth`, `console` and `referrals`. An app
without `referrals` fails at boot with `kernel.provider.missing`.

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
sessions of the owner.

## Routes

`partnersRoutes`, each with a session of the app audience:

| Route id | Method | Path | Answer |
|---|---|---|---|
| `partners.console-link` | POST | `/v1/partners/console-link` | `{ url, expiresAt, slug, role }`; 404 `partners.partner.none` for a user of no active partner |
| `partners.me` | GET | `/v1/partners/me` | `{ partnerConsole, role, slug, name }` |

`partnerConsoleRoutes(app)` gives three route tables. Call it after boot.

| Route | Member door | Operator door |
|---|---|---|
| `GET /members` | `members.read` | `partners.read` |
| `POST /members` `{ account, permissions }` | `members.write` | `partners.write` |
| `PUT /members/:id` `{ permissions }` | `members.write` | `partners.write` |
| `DELETE /members/:id` | `members.write` | `partners.write` |

The member route is under `/v1/partner-console`, the operator route under
`/v1/console/partners/:slug`. A partner session also has `GET /me` (the `me` answer of the console
shell), `GET /sessions`, `POST /sessions/:id/sign-out`, `POST /sessions/sign-out-others`, and
`GET` and `PUT /preferences/:key` under `/v1/partner-console`, and the enter, session and sign-out
routes of `auth` under `/auth/console/partner`.

`partnersConsole` adds to `consoleRoutes`:

| Route id | Method | Path | Leaf |
|---|---|---|---|
| `console.partners.list` | GET | `/v1/console/partners` | `partners.read` |
| `console.partners.create` | POST | `/v1/console/partners` | `partners.write` |
| `console.partners.get` | GET | `/v1/console/partners/:slug` | `partners.read` |
| `console.partners.update` | PATCH | `/v1/console/partners/:slug` | `partners.write` |
| `console.partners.owner` | PUT | `/v1/console/partners/:slug/owner` | `partners.write` |
| `console.partners.active` | POST | `/v1/console/partners/:slug/active` | `partners.write` |
| `console.partners.remove` | DELETE | `/v1/console/partners/:slug` | `partners.write` |
| `console.partners.sign-in-link` | POST | `/v1/console/partners/:slug/sign-in-link` | `partners.login_as` |
| `console.partners.login-as` | POST | `/v1/console/partners/:slug/login-as` | `partners.login_as` |
| `console.partners.of-user` | GET | `/v1/console/partner-of/:userId` | `partners.read` |

The list takes `state` (`live`, the default, `active`, `inactive`, `removed`, `all`), `q`, `page`
and `pageSize`. The figures of later parts of the program (links, users, integrations, offers, net
and gross revenue) read 0 until those parts count them.

## Pages

- Partner console: Overview (`overview.read`, empty until the dashboard), Members
  (`members.read`), Settings with General (language, time format, time zone, saved as the
  preference `partners.general`) and Sessions. Build the bundle with
  `lw console build --kind partner` and `{ "partner": ["/partners/ts/src/partner/"] }` in
  `console-kinds.json`.
- Operator console: Partners (Growth group) with New partner, and one partner with the active
  switch, the Members tab through the twin routes, and Settings (name, owner, sign-in link, Log in
  as, remove). `partnerUserTab` adds "Make partner" to the user page.
- Brand: a partner lives in the tenant of the operator console that creates it. With a tenant
  switch of more than one brand, the New partner dialog and the Settings tab show that brand
  (`useBrandName`). A partner does not move to another brand.

```tsx
<ConsoleApp {...partnerConsoleProps()} />
```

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
| `defaults.switches` | all off | `broadcasts`, `paymentsVisible`, `api`, `landingBuilder`, `bots` of a new partner. |

## Tests

```bash
pnpm lw-test modules/partners
```

The unit tests run the services, the routes and the pages on PGlite and jsdom. The integration
test races a member add and a partner create of one account on the test Postgres.
