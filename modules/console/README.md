# console

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/console` is the operator console of a Launchwright project. It is a React 19 SPA
with no SSR. The shell builds the sidebar and the route table from the `meta` of each
page and the leaves of the signed-in operator. A page whose leaf the operator does not hold is in
neither the sidebar nor the route table. The module also gives the kit (DataGrid,
zod forms, toasts, confirm dialog, unsaved-changes guard, data hooks), the generic pages, the
server endpoints of those pages, and a Vite bundle guard for the tenant console. Spec sections
2.11.7 and 2.26.6 describe it. The module is TS only.

## What it gives

| Import | Runs in | Content |
|---|---|---|
| `@launchwrighthq/console` | server | `consoleProvider`, `consoleRoutes(app, { extensions })`, `CONSOLE_KINDS`, `twinEndpoint`, `twinEndpoints`, `twinRoutes`, `stampTwinScope`, `consoleHostGate`, `queueConsole`, `consoleQueuePermissions`, `CONSOLE_QUEUE_WAKE`, `CONSOLE_PREFERENCES`, table `preferences`, the `console.*` leaves, the wire types (`Me`, `RoleView`, `SettingView`, the queue page shapes and more, also `ApprovalView` and the tenancy page shapes) |
| `@launchwrighthq/console/react` | browser | `ConsoleApp`, `ConsoleEnter`, `returnPath`, `rememberReturn`, `landingPath`, the router, the kit, `HeaderItemDef`, `HeaderItems`, `consolePage`, `lazyPage`, `modulePage`, `discoveredPages`, `sectionPages`, `consoleRedirects`, `BulkBar`, `ConsoleSignIn`, `createConsoleSignInClient`, `nextPath`, `signInHref`, `signInFailure`, `defineWidget`, `defineUserTab`, `defineReview`, `genericPages()`, `CONSOLE_CSS` |
| `@launchwrighthq/console/sign-in` | browser, tests | `createConsoleSignInClient`, `cookieValue` and their types, with no JSX. A package with another JSX setup (Solid) imports the sign-in client from here. |
| `@launchwrighthq/console/react/charts` | browser | `StackedBars`, `TimeSeries`, `Sparkline`, `FunnelChart`, `ChartFrame` and their types. Only this path loads `recharts` |
| `@launchwrighthq/console/react/board` | browser | `WidgetBoard`, `WidgetDrawer`, `EntityDialog`, `MAX_WIDGETS` and their types. Only this path loads `react-grid-layout` |
| `@launchwrighthq/console/react/stories` | browser | `stories`: one story per visual part of the console, for the Lab Kit section and the component pages. Each story answers its reads from sample data. No runtime export imports it |
| `@launchwrighthq/console/vite` | build | `bundleGuard({ forbid })`, `tenantConsole()`, `PLATFORM_PAGES`, `pageDiscovery()`, `enabledModules(config)`, `PAGES_MODULE`, `consoleKind({ kind })`, `kindGuard`, `buildConsoleKind`, `consoleKindsPlugin` (ESLint), `consoleDemo({ base, fixtures })`, `demoDefines`, `demoHookCode`, `DEMO_DATA`, `DEMO_HOOK_FILE`, `DEMO_HOOK_MARKER`, `consoleLoader({ brand, label, splash, root })`, `consoleLoaderHtml({ brand, label })` |
| `@launchwrighthq/console/example` | build | The example adapter of kind `console` (default export `consoleExample`) for `lw example record` and `lw example build` of `build`, `appRoutes`, `appPropsOf`, `entryScript`, `captureRootPlugin`, `readExampleFixtures` |
| `@launchwrighthq/console/analytics` | server | `analyticsConsole`: online users and the users of each minute of the last 30 minutes from `presence` of `analytics` |
| `@launchwrighthq/console/audit` | server | `auditConsole`: the audit log viewer and its filter menus on `AUDIT` of `audit`. It registers the leaf `audit.read`. Schemas `auditRowSchema`, `auditPageSchema`, `auditFiltersSchema`, lists `AUDIT_ORDERS`, `AUDIT_FILTER_FIELDS` |
| `@launchwrighthq/console/testing` | tests | `bootConsoleTest({ providers, tables, extensions })`: the console routes on PGlite, `call(user, path)`, `grant(userId, leaves)` |

The server submodules need their module (`module.toml` `[submodules]` `requires`). A project
passes the extensions of the modules it installs to `consoleRoutes`. A `ConsoleExtension` is
`{ module, permissions?, endpoints(a) }`; `consoleRoutes` registers its `permissions` (leaves that
only its console endpoints use) in `PERMISSIONS`. A module gives its own extension from
`@launchwrighthq/<m>/console` (submodule `console`, which requires `console` and `api`).

## Router

The console has its own small router (`createBrowserHistory`, `createMemoryHistory`, `Link`,
`useNavigate`, `useSearchParams`, `useParams`, `useBlocker`). The console needs one flat route
table, path params, search params and navigation blockers, and nothing else. With own code the
route table is a plain array (`buildRouteTable`), so a test reads it directly. Blockers run before
a link, before `navigate`, and on the browser Back and Forward buttons. A change of the search
params only never asks.

`createBrowserHistory(window, { base })` serves the console under a base path, such as
`/framework/examples/admin/`. Locations and `navigate` paths stay console paths (`/users`), the
address bar holds the base, and `Link` writes the base into its `href` (`history.href(to)`). A path
outside the base stays as it is, so the console shows its not-found page.

## Sign-in route

`ConsoleApp` has a sign-in route at `/sign-in`. It calls the routes of `auth`
under `/auth` of the same origin, and `auth` sets the session cookie:

1. `GET /auth/options` gives the methods. The read also sets the CSRF cookie of `http`. With no
   `password` method, the route says that password sign-in is off.
   With `password: { names: true }` (config `auth.methods.drivers.password.nameDomain`), the
   first field takes a user name too: `type="text"`, label `console.signIn.emailOrName`.
2. `POST /auth/password` with `{ email, password }`. A user name goes in `email` as typed, and
   `auth` adds `@<nameDomain>`. An answer with `secondFactor: 'totp'` opens
   the TOTP step, else the session is open.
3. `POST /auth/totp/verify` with `{ code }`, or `{ recoveryCode }` after "Use a recovery code".
4. The route reads `me` again and opens the `next` param, else `/`.

- The signed-out screen has a "Sign in" button. It opens `/sign-in?next=<this page>`
  (`signInHref`). `nextPath` takes only a path of this console, so `//host` and `https://host`
  give `/`.
- A refusal shows one sentence per `auth` code (`signInFailure`): wrong credentials, wrong code,
  blocked user, method off, rate limit. `auth.challenge.invalid` (an expired second step) goes
  back to the password step. With user names on, `auth.credentials.invalid` shows
  `console.signIn.error.credentialsName` and `auth.input.invalid` shows `console.signIn.error.name`.
- Each write sends the CSRF header from the `__Host-lw_csrf` cookie (double submit).
- The sign-in route and the signed-out, no-access and failed screens share one frame
  (`.lw-console-screen`). It shows the brand mark and name over a centred card on the
  `surface-container-low` ground. The card is 400 px wide, or the screen width less 16 px a side.
- Prop `signIn` takes `{ path, client }`. `createConsoleSignInClient({ baseUrl, fetch, cookies, csrf })`
  gives the client: `baseUrl` is config `auth.routes.prefix`. `signIn={false}` turns the route off.
- A client of the project may leave out `options()` and `signOut()`. The route then calls
  `methods()`, and the sign-out button uses the default client under `/auth`.
- The labels are `console.signIn.*` keys. A project `translate` that knows a key wins.

## Loading screen

While `me` loads, the console shows one column in the centre of the viewport (`.lw-console-loader`):
the brand mark (64 px, the logo image or the first letter on the primary colour), the name, a
40 px ring in `--lw-color-primary` on a tinted track, and a 15 px status line. The ring and the
line show after a grace of 200 ms, so a fast load does not flash them. Under
`prefers-reduced-motion` the ring does not turn.

The same screen can show before the JavaScript runs. `consoleLoader({ brand, label?, splash?, root? })`
of `@launchwrighthq/console/vite` puts the loader CSS in the head of `index.html` and the markup
in the empty `<div id="root">`. Give it the `brand` of `ConsoleApp`. `splash` names the
`brand-splash.css` of `lw brand build`, relative to the Vite root. Each colour reads the theme
first, then `--lw-brand-splash-accent`, then the text colour, because the page can paint before
the theme CSS loads. `ConsoleApp` renders the same box in its place and continues the grace, so
nothing moves when React takes over.

```ts
// apps/console/vite.config.ts
import { consoleLoader, pageDiscovery } from '@launchwrighthq/console/vite';

export default defineConfig(mergeConfig(consolePreset({ outDir: 'dist' }), { plugins: [pageDiscovery(), consoleLoader({ brand: 'Acme' })] }));
```

An app with one bundle per console kind gives `kindBrands: { partner: 'Acme partners' }`. The build
of a kind takes its entry, and a kind with no entry takes `brand`.

The plugin also puts a small script before the loader CSS. It reads the choice of the header theme
switch (`lw-console-theme`) and sets `data-theme` on `<html>` before the first paint, so a stored
dark choice shows no light flash. Under a strict content security policy, take one of two ways:

- `nonce` puts that value on the script and the style tag. A server that makes one nonce per answer
  gives its placeholder here.
- `scriptHash` of `consoleLoaderHtml` is the `script-src` source of the script (`'sha256-...'`).
  `documentCsp` of `http` finds the hash by itself.

An app with no Vite plugin calls `consoleLoaderHtml({ brand, label })`, which gives
`{ css, markup, script, scriptHash }`.

A page that suspends, such as a `lazy` page, shows the same ring and a status line in the centre of the content
area (`console-route-loading`, text `console.route.loading`) until it renders. The sidebar and
the header stay.

## Header items and sign-out

`ConsoleApp` takes `headerItems`: a list of `HeaderItemDef { id, permission?, component }`. The
shell renders each item in `.lw-console-tools`, before the tenant switcher, in list order. An
item with a `permission` leaf shows only when `me.permissions` holds it. Each item has its own
error boundary: a crash hides that item and writes `console.header.failed` with the id to the
browser log. Two items with one id throw `console.header.duplicate` at start. Under 1024 px the
items take a second row under the bar (`.lw-console-header-items`).

```tsx
<ConsoleApp
  pages={pages}
  headerItems={[
    { id: 'queue', permission: 'console.queue.read', component: QueueChip },
    { id: 'pause', component: ExecutionPause },
  ]}
/>
```

The footer of the sidebar has a sign-out button (icon `log-out`, label
`console.shell.signOut`); the header has none. It posts `/auth/sign-out` with the CSRF header through `signOut()` of
the sign-in client. A 401 answer counts as signed out. Then the shell opens the sign-in route.
With `signIn={false}`, the shell shows the signed-out screen and calls `onUnauthorized`. A
failure keeps the page and shows the error toast `console.shell.signOutFailed`.

- `signOut={false}` removes the button, for a project with its own sign-out page.
- `signOut={{ client }}` gives the client of the button. Default: the client of `signIn`, else
  `createConsoleSignInClient()`.
- `signOut={{ to: '/' }}` opens that console path after the sign-out, in place of the sign-in
  route. The session stays mounted. The demo console uses it.

## Pages

A page file exports `meta` and a default component:

```tsx
// apps/console/src/pages/articles.page.tsx
import { consolePage, EndpointGrid } from '@launchwrighthq/console/react';

export const meta = consolePage({
  path: '/articles',
  permission: 'articles.read',
  nav: { group: 'content', label: 'nav.articles', icon: 'file', order: 10 },
});

export default function Articles() {
  return <EndpointGrid id="articles" label="Articles" module="app" path="/articles" rowKey={(r) => r.id} columns={columns} />;
}
```

- `path` is `/a/b/:id`. `permission` is a leaf, or null for any operator with `console.enter`.
- `nav` absent: the page has a route and no sidebar entry (a detail page).
- `scope` is `both` (default), `platform` or `tenant`. The tenant console leaves out `platform`
  pages; the platform console leaves out `tenant` pages.
- `buildRouteTable({ pages, permissions, modules, tenant })` keeps a page when its module is
  installed, its scope fits and the operator holds its leaf. The sidebar and the routes come from
  that one list. A later page with the same path replaces an earlier one, so a project page
  replaces a generic page.
- `me` is read again every 30 s (`meIntervalMs`), so a revoked leaf removes its page.

### Navigation

The sidebar shows top entries in four groups (`TOP_GROUPS`): `overview`, `engage`, `platform` and
`setup`. The first group has no heading. A click on a group heading closes or opens the group, and
a closed group keeps its lit entry on show. The sidebar keeps the ids of the closed groups in the
preference `sidebar.closed` (`SIDEBAR_CLOSED_KEY`).

A page joins a top entry with `nav.parent`, an id of `CONSOLE_TOP_ENTRIES`:

| Top entry (id) | Group | Pages, in sidebar order |
|---|---|---|
| Dashboard (`dashboard`) | `overview` | `/` |
| Realtime (`realtime`) | `overview` | `/online` |
| Users (`users`) | `overview` | `/users`, `/audience` |
| Payments (`payments`) | `overview` | `/payments`, `/orders`, `/entitlements` |
| Notifications (`notifications`) | `engage` | `/notifications`, `/broadcasts`, `/mail` |
| Content (`content`) | `engage` | `/notes`, `/modals`, `/abtests` |
| Growth (`growth`) | `engage` | `/referrals`, `/partners`, `/partner-requests`, `/partner-bots` |
| Integrations (`integrations`) | `platform` | `/api-keys`, `/webhooks`, `/bots`, `/userbots` |
| Operations (`operations`) | `platform` | `/queue`, `/approvals`, `/audit`, `/ratelimit` |
| LLM (`llm`) | `platform` | `/llm/calls`, `/llm/prices`, `/llm/prompts` |
| Admins (`admins`) | `setup` | `/admins`, `/roles` |
| Tenants (`tenants`) | `setup` | `/tenants` |
| Settings (`settings`) | `setup` | `/settings`, `/sessions`, `/domains` |
| UI elements (`ui-elements`) | `setup` | one page per story group, in a demo build |

The top entry gives the label, the icon, the group and the place of its pages. With one page, it
is a link to that page. With two pages or more, it is a parent: a button with a chevron that turns
when the parent opens. An open parent shows its pages under it as indented child links, each with
the `nav.label` of its page, so each page keeps its own path. The page shows no tab row of the
top entry, only its own section tabs.

The parent of the lit page opens on load and on a navigation to one of its pages. A click on a
closed parent opens it, and goes to its first page when no page of the parent is lit. A click on
an open parent only folds it. A closed parent that holds the lit page is lit itself. The sidebar
keeps the ids of the open parents in the preference `sidebar.open` (`SIDEBAR_OPEN_KEY`).

A page with another `parent` label makes a product top entry: its group and its icon come from its
first page. A page with no `parent` is a top entry of its own in its `nav.group`.

```tsx
export const meta = consolePage({
  path: '/approvals',
  permission: 'approvals.read',
  nav: { group: 'platform', parent: 'operations', label: 'console.nav.approvals', icon: 'circle-check', order: 20 },
  navCount: async (client, signal) => (await client.get<{ pending: number }>('/approvals/count', undefined, signal)).pending,
});
```

`navCount(client, signal)` reads the count of the pill of the entry, and null shows no pill. Each
child link shows the count of its page, and a closed parent shows the sum of its pages. The counts
are read again every `NAV_COUNT_MS` (60 000). A count above 99 shows `99+`. A count of 0 shows no
pill. In rail mode a count is a dot on the icon, with no number.

`nav.icon` is a `ConsoleIconName`: a lucide name of `ICON_NAMES`, such as `layout-dashboard`, or
an old name of `ICON_ALIASES` (`alert`, `card`, `chevron`, `columns`, `dashboard`, `flask`,
`refresh`). The console imports each lucide icon on its own, so a bundle holds the set only. A
name outside the set fails the type check, and `consolePage` and `Icon` throw
`console.icon.unknown`, whose message names `ICON_NAMES`. A guard of the module fails when two top
entries of one console kind draw one icon. A `navCount` that is no function throws
`console.page.nav_count`.

The footer of the sidebar shows the operator: the initials, the name (else the email, else the
user id), the role and the sign-out button. The header shows the breadcrumb (group, top entry,
page), the header items, the counters of the page (`HeaderSlot` with `HeaderCounter`), the time
of the last good answer (`LastUpdate`, "Last update: 21:19:00"), the tenant switcher, the refresh
button, the environment pill and the theme switch.

### Page discovery

The console build finds the project pages by the `*.page.tsx` suffix, so a new page file needs no
list entry. Add the `pageDiscovery()` plugin to the Vite config of the console app, then import
`pages` from the virtual module:

```ts
// apps/console/vite.config.ts
import { consolePreset } from '@launchwrighthq/build';
import { pageDiscovery } from '@launchwrighthq/console/vite';
import { defineConfig, mergeConfig } from 'vite';

export default defineConfig(mergeConfig(consolePreset({ outDir: 'dist' }), { plugins: [pageDiscovery()] }));
```

```tsx
// apps/console/src/main.tsx
import { pages } from 'virtual:lw-console-pages';
// ...
createRoot(root).render(<ConsoleApp pages={[...(await genericPages()), ...pages]} />);
```

- The plugin reads every file under `src` of the Vite root (`dir`) whose name ends in `.page.tsx`
  (`suffix`), in nested folders too. It skips `node_modules`.
- Each page loads by route. The first load holds the `meta` of every page (`<file>?lw-facts`), and
  the component loads when its route opens. The plugin runs `meta` apart from the component, so
  `meta` holds no side effect. A chunk that a deploy removed goes through the stale bundle reload.
- A build leaves out the pages of a module that the project does not enable. The plugin reads
  `launchwright.config.ts`, and `modules` (a list, or `false` for every page) replaces that read.
- A module lists its pages with `modulePage('<module>', <facts>, () => import('./x.page.tsx'))`. The
  facts are in a `page-facts.mts` file that imports no component. Write the module as a string and
  the import at the call, as the build reads the call.
- `discoveredPages(files)` turns the files into page entries, sorted by file path, with section
  tabs and optional tab segments applied. A file with no `meta` or no default component fails the
  build and names the file. Two files with one path fail the build and name both files.
- A dev server reloads the page when a page file is added or removed.
- Declare the virtual module once in `src/vite-env.d.ts`:
  `declare module 'virtual:lw-console-pages' { export const pages: import('@launchwrighthq/console/react').PageEntry[]; }`.

### Section tabs and tab segments

Pages with one `section` share a tab bar over the page. `tab` gives the label and the place of the
page in the bar:

```tsx
export const meta = consolePage({
  path: '/customers/groups',
  permission: 'groups.read',
  section: 'console.section.customers',
  tab: { label: 'console.tab.groups', order: 20 },
});
```

- Give `section` and `tab` together. The bar takes `section` as its accessible name, so a label
  or an i18n key fits. Tabs go by `order` (default 100), then by label.
- The bar shows the tabs whose leaf the operator holds. A click on a tab goes to its path, with the
  params of the current path filled in.
- A path that ends in `/:name?` is an optional tab segment: `/customers/groups/:id/:tab?` answers
  `/customers/groups/g1` and `/customers/groups/g1/limits`. `useParams().tab` is absent on the first.
  The sidebar entry stays on the path without the segment.
- `sectionPages(entries)` applies both rules to a page list. `discoveredPages` calls it.

### Redirects

`consoleRedirects({ from: to })` maps old paths to new ones, so old bookmarks open the moved pages:

```ts
const pages = [...generic, ...discovered, ...consoleRedirects({ '/groups/:id': '/customers/groups/:id', '/jobs': '/queue?workers=1' })];
```

- Each old path becomes a page entry with no leaf, no module and no sidebar entry. It replaces the
  history entry with the target, so the Back button skips the old path. The target page checks
  its own leaf.
- The target fills the params of the old path. The query of the old URL stays, and a key that the
  target sets wins.
- `consoleRedirects` throws for a target that does not start with `/`, a target equal to the old
  path, a target param that the old path lacks, and a target that another redirect moves again.
- Put the redirects last, so an old path that a page still uses goes to the redirect.

### Generic pages

`genericPages()` gives the pages below. A page registers only when its module is in
`me.modules`. The pages live in `src/console/`; the endpoints behind them come from the module
(its `@launchwrighthq/<m>/console` extension) or from the console core.

| Path | Module | Leaf | Scope | Data |
|---|---|---|---|---|
| `/` dashboard | `console` | none | both | widgets on `WidgetBoard`, layout in `dashboard.layout` |
| `/users` | `auth` | `users.read` | both | `authConsole` of `@launchwrighthq/auth/console` |
| `/users/:id` | `auth` | `users.read` | both | `authConsole` (`GET /users/:id`), then the user tabs (see below) |
| `/sessions` | `auth` | none | both | `authConsole` (own sessions; all of the tenant with `auth.revoke`) |
| `/admins` | `rbac` | `roles.read` | both | `GET /admins`, `POST /admins/assign`, `/admins/unassign` |
| `/roles` | `rbac` | `roles.read` | both | `GET /roles`, `POST /roles`, `/roles/:id/grant`, `/roles/:id/revoke`, `/roles/:id/delete` |
| `/audit` | `audit` | `audit.read` | both | `auditConsole` of `@launchwrighthq/console/audit` (see Audit page) |
| `/approvals`, `/approvals/:id` | `approvals` | `approvals.read` | both | `approvalsConsole` of `@launchwrighthq/approvals/console` |
| `/api-keys` | `api` | `console.keys.read` | both | `GET /api-keys`, `POST /api-keys`, `/api-keys/:id/revoke` |
| `/webhooks` | `webhooks` | `webhooks.read` | both | `webhooksConsole` of `@launchwrighthq/webhooks/console` |
| `/domains` | `tenancy` | `tenancy.domains` | both | `tenancyConsole` of `@launchwrighthq/tenancy/console` |
| `/tenants` | `tenancy` | `tenancy.read` | platform | `tenancyConsole` (`GET /tenants`, `POST /tenants`, `/tenants/:id`) |
| `/notifications` | `notify` | `notify.read` | both | `notifyConsole` of `@launchwrighthq/notify/console` |
| `/bots` | `telegram` | `telegram.bots.read` | both | `telegramConsole` of `@launchwrighthq/telegram/console` |
| `/userbots` | `userbots` | `userbots.read` | platform | `userbotsConsole` of `@launchwrighthq/userbots/console` |
| `/queue` | `queue` | `console.queue.read` | both | `queueConsole` of `@launchwrighthq/console` (see Queue page) |
| `/settings` | `config` | `console.settings.read` | platform | `GET /settings`, `PUT /settings/:key`, `POST /settings/:key/reset`, `GET /settings/:key/history` |
| `/online` | `analytics` | `console.analytics.read` | platform | `analyticsConsole` |
| `/payments` | `payments` | `payments.read` | platform | `paymentsConsole` of `@launchwrighthq/payments/console` |
| `/llm/calls` | `llm` | `llm.calls.read` | platform | `llmConsole` of `@launchwrighthq/llm/console` (`GET /llm/calls`) |
| `/llm/prices` | `llm` | `llm.prices.read` | platform | `llmConsole` (`GET /llm/prices`; `POST /llm/prices` with `llm.prices.write` and a reason) |
| `/llm/prompts` | `llm` | `llm.prompts.read` | platform | `llmConsole` (`GET /llm/prompts`, `/llm/prompts/versions`; `POST /llm/prompts/versions` with `llm.prompts.write` and a reason) |

The user page `/users/:id` shows the account, then one tab per user tab that the operator may
see. `auth` gives the tabs `devices` (`users.read`, `GET /users/:id/devices`) and `sessions`
(`auth.revoke`, `GET /sessions?userId=`). Another module adds a tab with
`defineUserTab({ id, label, module, permission, order, component })`. The project passes the tabs
to `ConsoleApp` in `userTabs`, for example `modalsUserTabs` of
`@launchwrighthq/modals/console/react`. A tab shows only when its module is in `me.modules` and
the operator holds its leaf. Tabs sort by `order` (default 100), and the query `?tab=<id>`
selects one. The users list links each email to the user page.

A page whose endpoint does not answer yet (`http.not_found`) shows a notice that names the
module and the endpoint. The approvals page shows the request of each kind with the component of
`defineReview(kind, Component)`, else the payload as JSON. The component gets `request` with the
`detail` that the kind loads, and `setInput(input)`, which sets the input that an approval posts.
`setInput` is absent when the reader cannot approve the request. An approved request that its kind
keeps open offers only Reject. When the detail does not load, the page shows a notice and
`request.detailFailed` is true. The settings page builds one zod form
per key from `describe()` of the config module. A feature flag (type `flag`) shows as a toggle
with its rollout: every user, a percent of the users or tenants, or listed ids. Every save and
every reset asks for a reason. Each save writes the `audit` row `console.settings.set`, and each
reset `console.settings.reset` (config `console.settings.auditActions` renames both): entity `config`, the key as the entity id, `{ value }` in force
before and after, and `meta` `{ reason, scope }` (a reset adds `removed`). The row also holds the
reason in its `reason` column and the client address (`ctx.ip`) in its `ip` column. A write to a
custom scope adds `scopeId` to `meta`.

### Audit page

The audit page `/audit` reads `GET /v1/console/audit` by page number, 50 rows a page by default.

| Part | Behavior |
|---|---|
| `GET /audit` | Filters `actor`, `action`, `entity`, `entityId`, `from`, `to`, and `q` (a text search, 200 characters at most). `order` is `at`, `-at`, `actor`, `-actor`, `action` or `-action`, default `-at`. `offset` (0 to 100000) or `cursor` picks the page. An `offset` with a `cursor` gives 400 `audit.query.offset`. The answer is `{ rows, nextCursor }`, with no total. |
| `GET /audit/filters` | `field` (`actor`, `action` or `entity`) and an optional `q`. It answers `{ values }`: the distinct values of the tenant, at most `audit.maxLimit`. |
| Page | Sortable columns Time, Actor and Action. A `date-range` filter Time sends `from` and `to`. Select filters Actor, Action and Entity, with the values of `GET /audit/filters` read once per page view and the empty choice `Any` (`console.grid.any`). The grid fills the window. Entity id stays a text filter. |

A count over `audit_log` reads every row of the tenant, so the page has no total. It offers the
next page while a page is full.

### Queue page

The queue page `/queue` lists the jobs of the `queue` module by state and kind. A row
opens the job with its payload, result, attempts, lease losses and effects. Over the jobs, the page
lists the escalated effects across jobs: `uncertain` with no check planned, because the
reconciler gave up or the policy is `manual`.

The stat strip of the page reads `GET /queue/figures`: the queued, running and waiting jobs of now,
and the jobs that ended as done, failed or dead in the last 24 hours (by `updated_at`) with the 24
hours before. Only the ended counts show a change, because a state of now has no prior period.

`queueConsole` reads the tables `queue.jobs` and `queue.effects` by SQL. `@launchwrighthq/queue`
is an optional peer of console, and only the cancel action loads it, for `cancelJob`. Without the
package, a cancel throws `console.queue.peer`. Pass
`queueConsole` to `consoleRoutes(app, { extensions: [queueConsole] })`. `me.modules`
lists `queue` only when `queueConsole` is mounted (`MOUNTED_ONLY_MODULES`), so the page never
shows without its endpoints.

| Action | Takes | Change (contracts/jobs/states.json) |
|---|---|---|
| Cancel | `queued`, `failed`, `waiting`, `paused` | The job goes to `cancelled`. In the same transaction, its `notify` event resumes, and the woken jobs get a wake message. |
| Cancel | `running` | Sets `cancel_requested_at`. The worker stops the job at its next heartbeat, and the `notify` event resumes then. |
| Pause | `queued`, `failed`, `waiting` | The job goes to `paused` with `paused_from`. |
| Resume | `paused` | The job goes back to `paused_from`. A move to `queued` or `failed` adds 1 to `generation`. |
| Replay | `dead` | The job goes to `queued` with `attempts = 0`, `lease_losses = 0`, no `last_error` and a new `generation`. |
| Release | `waiting` on `job.held:<id>` | A job that `onLeaseLoss: 'hold'` held goes to `queued` with a new `generation`. |
| Decide | an `uncertain` effect | The effect goes to `confirmed` (with an optional result of 64 KB at most) or `failed`. Each job that waits on `effect.settled:<id>` goes to `queued` with a new `generation`. A paused one gets `paused_from = 'queued'`. |

- Each action locks its row and writes its audit row in one transaction: `queue.job.<action>`
  with the state before and after and the optional reason, or `queue.effect.decide` with the
  required reason.
- An action on a state that it does not take answers 409 `queue.job.state`. A second decision
  answers 409 `queue.effect.state`.
- After the commit, the jobs that became claimable get a wake message `{ id, generation }`
  through `CONSOLE_QUEUE_WAKE`, when the project binds it. Without it, the claim poll finds them.
- `console.queue.read` lists the jobs of the operator's tenant. `console.queue.system` adds the
  system jobs, which have no tenant, and the effects with no job.

### Environments, custom scopes and key families

When a key of the project takes the scope `environment` or a custom scope of setting
`config.scopes` (for example `team`), the settings page shows a scope picker. The operator picks
the scope and types an id, such as the name of another environment. The page then reads `GET /settings?scope=<scope>&id=<id>`, and each field gives the value
in force for that id with the scope as its `source`. Without a pick, a key that takes
`environment` reads the row of the environment of the app. The "Applies to" select of a form
offers the global row, this tenant, this environment and the picked custom scope id, when the key
takes that scope. It names the global row "Every tenant", "Every environment" or both.

`PUT /settings/:key` and `POST /settings/:key/reset` take `{ scope, id }` in the body. `scope` is
`global` (the default), `tenant`, `environment` or a custom scope. `tenant` writes the row of the
operator's tenant, which comes from the session. `environment` writes the row of `id`, or of the
environment of the app without an `id`. A custom scope writes the row of `id`.

A value of an environment applies to every tenant in it. So a write or a reset with scope
`environment`, or with scope `global` on a key that takes `environment`, needs
`console.settings.write` from a global role.

A change that a guard of the `config` module refuses (`ConfigService.guard`) answers with the code
and the message of the guard. The status is 400 when the code names no other one.

`PUT /v1/console/settings/:key` also takes `expected`, for a compare-and-set write. `expected` is
`{ value }` with the value of the row that the page read, or `null` when the page read no row. When
the row of the scope holds another value, the request answers 409 `config.conflict` and writes
nothing. Without `expected`, the write does not compare. `POST /v1/console/settings/:key/reset`
takes the same `expected`, so a reset never removes a value that another operator just set.

A key family, such as `mail.share.{provider}`, shows as one card with the badge `family`. The
card has one input per `{name}` part, and a save writes the member key that the parts give, for
example `mail.share.resend`. A member key with a stored row or a default of its own shows as
its own card with the badge `member of <family>`. Each field of `GET /settings` carries `scopes` (the scopes besides
global and machine) and, for a family or a member key, `family` (the family pattern). A key that
takes `environment` also carries `environment`, the environment of the read.

The settings endpoints refuse a bad scope or key with these codes:

| Status | Code | When |
|---|---|---|
| 400 | `config.scope.invalid` | The scope is not a custom scope of the project, or a custom scope write has no `id`. |
| 400 | `api.input.invalid` | The body names `machine`. The console writes no machine row. |
| 400 | `config.family.key` | The key is a family pattern. Write a member key. |
| 400 | `config.key.unknown` | The key is in no entry and no family of the registry. |
| 403 | `config.scope.denied` | The key takes no row of that scope. |
| 403 | `console.settings.write.global` | The value applies to every tenant, and the operator holds the leaf only in one tenant. |

## Kit

| Part | Does |
|---|---|
| `DataGrid` | Server pages (`offset` with a total, or `cursor`), sort and filters in the URL (`page`, `size`, `sort=-key`, `cursor`, one key per filter; `prefix` for two grids). The column order, the hidden columns and the column widths are saved per operator as preference `grid.<id>` (`{ order, hidden, widths? }`). A column takes `width` and `minWidth`; the operator drags the edge of a header, or types a width in the columns menu (48 to 1200 px). A column takes `kind` and `cell` options (see Cell kinds), and `hint`, a tooltip on an info icon in its header. The grid has four states in `data-state`: `loading` (a skeleton until the first answer), `error` (an alert with "Try again"), `empty` (an empty state, with "Clear filters" when a filter is set) and `ready`. The empty state shows `emptyText` (default "No rows."), the console icon `emptyIcon` above it, the line `emptyDescription` under it, and `emptyAction`, such as the create button of the page, when no filter is set. `bulkActions` (`{ id, label, permission?, danger?, confirm?(rows), run(rows) }`) adds a check box per row and one in the header for the rows of the page. The selection holds rows across pages, and a change of the filters, the sort or the page size clears it. The bulk bar is at the start of the footer. It shows the count, one button per action whose leaf the operator holds, and "Clear the selection". An action runs once with every selected row, after its confirm dialog when it has one. On success the grid clears the selection and reads again; on a failure the bar shows the error and keeps the selection. An operator who may run no action gets no check boxes. A sortable header shows a sort icon: an up and down arrow, or one arrow for the sort that is on. A filter has `type` `text`, `select`, `chips` (`FilterChips`, for two to four choices), `multi`, `date-range`, `number-range` or `boolean`. A `multi` value is a list with commas, and a range uses the two keys `<key>From` and `<key>To`. `filterSlot` draws a control of the page after the filters. Each set filter has a chip with a remove button under the toolbar, and "Clear all" takes every filter away but not the search. With `filterMode="apply"` the filters wait for the "Apply" button, which shows the count of the changed filters. The toolbar holds one compact control per filter: the label stays for assistive technology and is hidden on screen, and a text filter shows it as the placeholder. "Columns" opens the column menu as a popover under the button: the place, a grip that takes a drag, the arrow keys, Home and End, a check box and the width of each column. The last visible column cannot be hidden. "Restore the default columns" drops the saved order, visibility and widths. The header stays on screen while the rows scroll in the grid. `fill` gives the grid the rest of the window height, from a window width of 640 px. `density="compact"` draws rows of 32 px. `totalRow` (`{ label, values, at? }`) pins the totals under the header or at the foot. `selectedRowId` marks the open row, and `onRowDoubleClick` runs on a double click. The pager shows the row range (`1 to 25 of 240`), the page window of `pageWindow` and chevron buttons; with one page it shows the range only. A row action is an item of the row menu. It takes `tip` (a second line), `unavailable` (the reason, in a tooltip: the item keeps the focus and runs nothing), `danger` (after a separator) and `busy`. While an action runs, the row menu is off. A read that fails with rows on screen keeps the rows and shows the failure over them. The grid stays the console's own table. |
| `EndpointGrid` | A DataGrid over one console endpoint. The grid state becomes the query. A change of `path` or `query` reads again. |
| `useZodForm`, `Form` | A zod schema checks the form; `serverErrors` shows the field errors of a refused write. A dirty `Form` turns on the leave guard (`guard`, default true), and asks before the kit `Dialog` or `Sheet` that holds it closes by Escape, the close button, the scrim or `useOverlayClose` (`closeGuard`, default true). `Form` takes `className` (added to `lw-console-form`), `actionsClassName` (added to `lw-console-actions`), `actions` (content of the actions row before the submit button, such as a Cancel button) and `submitWhenClean` (default true; false keeps the submit button off while `form.dirty` is false). |
| `PageHeader`, `PrimaryAction`, `ActionButton` | The title row of a page. `PageHeader({ title?, description?, crumbs?, count?, countLabel?, actions?, primary? })` draws its buttons in the title row of the shell, and its `title` and `description` replace those of the meta, so a page never draws its title a second time. Outside the shell it draws the whole head. `crumbs` (`{ label, to? }`) adds breadcrumb steps between the sidebar entry and the title. A step with `to` is a link that the leave guard holds. `count` draws the kit `Count` after the title: `null` is a placeholder until the first answer, and `undefined` is no count. `countLabel` is its unit for assistive technology, by default the title in lower case. `PrimaryAction({ label, icon?, onClick?, to? })` is a primary button with a leading icon, `plus` by default. `ActionButton` is a kit `Button` with a leading console icon. |
| `HeaderSlot`, `HeaderCounter`, `LastUpdate` | `HeaderSlot` draws its children in the header bar. `HeaderCounter({ icon, value, label })` is a live figure there, with `label` as its tooltip. `LastUpdate` shows the time of the last good answer of any poll (`useLastAnswer`). |
| `LoadFailure`, `ReadFailure` | `LoadFailure({ error, onRetry, t, staleAt? })` is an alert with an icon, the status, path and message of the server, and "Try again". `staleAt` is the time of the rows still on screen, or `null` when it is not known. `ReadFailure({ message, onRetry })` is one line with a retry button, for a field whose choices did not load. |
| `useRefreshing()` | True while a poll reads after `refreshAll()`. The refresh button of the header turns its icon with it. |
| `FilterChips` | Segmented chips of one filter, two to four choices, each with an optional `count`. A grid filter of type `chips` draws them in the toolbar, before the other filters. More choices: a `select` filter. |
| `TimeCell`, `PersonCell`, `StatePill` | Grid cells. `TimeCell({ at })` shows "5 minutes ago" with the exact time in a tooltip. `PersonCell({ name, handle?, avatar? })` shows the initials or the image, the name and the handle under it. `StatePill({ tone })` is a coloured pill; `tone` is a status tone or `primary`. |
| `FormSheet`, `FormDialog` | `FormSheet` is a create form in a sheet on the right edge, with one field or with many. `FormDialog` is a short edit in a modal dialog. Each takes `open`, `onClose`, `title`, `description?`, `form` of `useZodForm`, `onSubmit`, `submitLabel?`, `busy?`, `error?` and `closeGuard?`, and has a Cancel button. `error` shows the refusal of the last submit above the fields. `FormSheet` takes the `size` of the kit `Sheet` (default `xl`, 576 px), and its buttons stay at the bottom edge while the fields scroll. While the form is dirty, Cancel, Escape, the close button and the scrim ask before they close (`closeGuard`, default true). The route leave guard stays off. |
| `SheetForm`, `SheetStep` | The parts of a flow with several steps in one open kit `Sheet`. `SheetForm` is the form of `FormSheet` without the sheet, and takes `form`, `onSubmit`, `submitLabel?`, `busy?`, `error?` and `closeGuard?`. `SheetStep({ step })` holds the body of the step: when `step` changes, the focus moves to the first control in it, or to the sheet when it has none. A step that is no form ends with `SheetFooter` of `@launchwrighthq/ui/react`. |
| `FormLayout`, `FormSection`, `FormField`, `ChipPicker`, `ChipMultiPicker`, `StickyFooter` | The layout of a long form. `FormLayout({ aside?, footer? })` holds the sections, a preview column that stays in view, and the actions in a footer that sticks to the bottom of the window. `FormSection({ title, info?, actions?, columns })` is a card with 1 or 2 columns of fields. `FormField({ label, info?, hint?, error?, count?, wide? })` gives its render function the `id` and ARIA props of the control, and shows a character counter `count` of `max`. The chip pickers take one choice or many of a few. |
| `DateField` | A date, or with `mode="datetime"` a date and a time: the `DateInput` of the kit over UTC days, in place of a native date input. The operator types the date or picks it in the calendar. The value is `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm` in UTC, and `''` is no date. `error` shows the sentence of a check under the field. |
| `JsonEditor`, `TypedFields`, `checkJson` | `JsonEditor({ label, value, onChange, schema? })` is a monospace JSON box that shows the parse or `schema` error under it and has a Format button. `TypedFields({ fields, value, onChange, errors? })` gives one input per field of a known shape: `text`, `number`, `boolean`, `choice` or `date`. Use it in place of a raw JSON box when the shape is known. |
| `PhonePreview` | A phone frame with one message as a chat bubble: `sender`, `image`, `title`, `body` and `buttons`. A form beside it updates it on each key press. |
| `useUnsavedChanges(dirty)` | The leave guard: a confirm dialog before the page changes. |
| `useUnsavedClose(dirty)` | The close guard: the same confirm dialog before the enclosing kit `Dialog` or `Sheet` closes, through `useCloseGuard` of `@launchwrighthq/ui/react`. Outside an overlay it does nothing. |
| `useConfirm()` | `await confirm({ title, body, danger })`. With `phrase`, the confirm button stays off until the operator types that exact text; `phraseLabel` names the field (default `Type <phrase> to confirm`). |
| `usePoll(load, intervalMs, { key, cacheKey })` | Reads, keeps the last good answer through a failed read, `amend` for a write's answer. `refreshAll()` re-runs every mounted poll. A beat of the interval is skipped while the read before it is out. An answer shows only when it is newer than the one on screen: a read that started before an `amend`, a `refresh` or a new `key` is dropped. `cacheKey` names the read in the poll cache of the tab: a new mount shows the last answer at once, and two polls of one key at one time share one request. `clearPollCache()` empties the cache. |
| `useWrite(fn, { done, refusals, onDone, key, toastErrors })` | Busy flag, a toast for the result, a sentence per refusal code, field errors. `done` is the sentence of the toast, `false` for no toast, or `(result, ...args) => string \| false`, which gives the sentence from the result and the call arguments. One call runs at a time. With `key: (...args) => string`, calls with different keys run at the same time, and a call whose key runs resolves `undefined` at once. `busy` is true while any call runs, `busyKeys` holds the keys that run, and `isBusy(key)` reads one, for example to disable the button of one grid row. `error` and `fields` hold the result of the call that ended last, and the next `run` clears them. `errorText` is the sentence of `error`: the one of `refusals`, else the general failure text. `toastErrors: false` shows no toast for a refusal, so a form can show `errorText` as its `error`. Pass `!open` for a form in a drawer: a refusal that comes after the drawer closed is then a toast. |
| `usePreference(key, accept)` | A saved preference of the operator on the server. |
| `TimeSeries`, `StackedBars`, `Sparkline`, `ChartFrame` | The chart kit of `@launchwrighthq/console/react/charts`, drawn with `recharts` 3. Rows are `{ at, <series key>: number }`. A chart is `role="img"` with its `label`; it says "loading" while the read is out and "no data" for an empty range, never one for the other. A hover, a tap or the arrow keys on the focused plot open a tooltip box: the time, each shown series with its swatch and value, the total of stacked bars, and the `tooltipNotes`. `formatValue` writes the axis and the tooltip, and a series can carry its own. `formatTime` writes the tooltip head, `formatTick` the time axis. Without them a time reads in the console time zone, and the axis (`tickText`) leaves the year out. The legend sits centred under the plot. With two or more series each item hides and shows its series, and the last one stays; one series is a plain label. `toggleable={false}` turns the buttons off. |
| Chart props | `mark` (`{ at, label }`) draws a dashed rule, and `markAtEnd` puts it after its point. `span` (`{ from, to, unit }`) puts every hour or day on the axis and draws a slot with no row as 0. `wholeValued` keeps the value axis on whole steps. `TimeSeries` takes `prior` rows (dashed lines, named by `priorLabel` in the legend and the tooltip) and `dots`. `StackedBars` takes `grouped` (side by side, no total), `ticks`, `totalLabel` and `line` (`{ series, formatValue, sharedAxis? }`), a line on a right axis or on the axis of the bars. A bar is 48 px wide at most. |
| `CHART_COLORS` | The eight series colours, `--lw-data-1` to `--lw-data-8` of the theme CSS. A series takes the colour of its position, or its own `color` (1 to 8). `--lw-console-chart-1` to `-6` stay as aliases. |
| `Compare`, `changeOf` | The signed change against a prior figure with a trend icon: a percent of the prior size, or with `points` percentage points of two shares. Nothing against a prior of 0 or for a change that rounds to 0. `inverse` marks a rise as bad. The sentence is the tooltip, on hover, focus and tap. `bare` draws the icon and the change with no button, for a host that is a button. |
| `StatStrip`, `ShareFigure` | A row of figures. `appearance="cards"` (default) draws one `StatCard` per cell. `appearance="cells"` draws hairline cells with columns by cell count (1 to 7) and the width of the strip. With `title` the strip is a card with its `action` in the head; `bare` draws no box. A cell takes `corner` or `delta` (a `Compare`), `share` with `shareHint` (a tooltip sentence), `muted`, and in `cells` also `secondary`, `live` and `below`. |
| `RangeSelect`, `rangeSpan`, `useRangeParam`, `useRangePoll` | The ranges `today`, `yesterday`, `7d`, `30d`, `90d` and `all` in UTC days, with an optional compare check box (`all` has no prior period). The entry "Custom range" opens the `DateRangeFilter` of the kit, and `custom={false}` leaves it out. A custom range is one text, `<fromISO>/<toISO>`, with the end outside the range: `customRange(from, to)` makes one and `isCustomRange` tests for it. `useRangeParam(first, { key, ranges })` keeps the range of a page in its URL. `rangeSpan(range, now)` gives `{ from, to, prior }`. `useRangePoll(read, range, { compare, intervalMs, cacheKey, now })` reads `read(span, compare, signal)` again when the range or the compare flag changes, and its `data` stays undefined until the answer belongs to the range shown. |
| `FunnelChart`, `FunnelPicker`, `funnelShapes`, `shareText` | `FunnelPicker` puts a select over the chart when a page has several `funnels`, and saves the choice in the preference `funnel.<id>`. `FunnelChart` is a conversion funnel of `steps` (`{ key, label, value, prior?, hint? }`). The first step is a large figure. Each later step is one shape that narrows from the step before (a nonzero step at least `FUNNEL_MIN_EDGE`, a step of 0 a `FUNNEL_ZERO_EDGE` rule), with its count and its share of the first step. Each step takes focus, and its tooltip gives the count, the share of the step before, the share of the first step, the change against `prior` and the `hint`. Under 480 px of its own width (`FUNNEL_VERTICAL_BELOW`) the funnel runs top to bottom. A step that counts more than the step before is an alert, never clamped. `shareText` cuts a share to 0 decimals from 10%, 1 from 1% and 2 significant digits below, and a nonzero part never reads `0%`. |
| `WorldMap` (subpath `./world-map`), `WORLD_MAP_WIDTH`, `WORLD_MAP_HEIGHT` | The kit world map: the Natural Earth 110m atlas without Antarctica in a 960 by 470 box, one path per country with `data-country` (the ISO 3166 alpha-2 code), shaded by the square root of its figure in `values`, and a dot for a country too small for the atlas. A hover shows the country (`countryName`), `formatValue` of its figure and its share under `metric`. `loading` draws the land as `MapSkeleton`. The subpath keeps the atlas in its own chunk: load it with `lazy`. `shade` and `dotRadius` give the scale. `mode="bubbles"` draws plain land, one bubble per country and the names of the countries that fit; `zoom` adds zoom in, zoom out and reset buttons, and a drag pans a zoomed map. |
| `CounterGroup` | A row of counters (`{ key, label, value, prior?, inverse?, points?, format?, hint?, secondary?, live?, action?, loading? }`) over one `range`, or several rows with `rows`. Hairline cells by default, stat cards with `appearance="cards"`; `bare` draws no box. Each counter with a `prior` shows its change, in a sentence that names the prior period of the range (`console.counters.vsPrior.<range>`). `compare={false}` or the range `all` hides the changes. With `onRangeChange` (and `onCompareChange`), a `RangeSelect` drives the range (and the compare). With `title` the group is a card with the range select in its head, and a widget frame takes that head. `loading` keeps the labels over skeletons; `error` with `loading` shows the sentence and a retry button. |
| `defineWidget` | A widget with a leaf and a module. `span` is its width in 1 to 4 columns and `h` its height in tiles of 80 px with a 16 px gap; with no `h`, or with `fit: true`, the card follows its content. `bleed: true` lets the body fill the card to its edges under the head, for a map. `group`, `icon` and `hint` describe it in the drawer. `entity` (`{ description, Picker, Label }`) asks for one entity, and the body gets its id. A widget with `ranges` also offers a custom range, except with `customRange: false`. In a card under 480 px the range select takes a line under the title. |
| `WidgetBoard` (subpath `./react/board`) | The dashboard board: four columns, two under 900 px of board width and one under 600 px. In edit mode the grip moves a widget and the corner button sizes it in whole tiles, by pointer or by keyboard (Enter lifts and drops, the arrows move, Escape puts back), and a live region says each step. The drawer adds a widget by its button or a drag, 24 at most. Remove and Reset offer Undo for 10 seconds. Each change saves in `dashboard.layout` 500 ms later and on unmount; a failed save shows an alert with Retry. A widget that the operator may not see now keeps its place. `readOnly` with `layout` and `owner` draws the board of another operator. |
| `usePreference` | A saved value of the operator: `{ value, ready, readError, saveError, save, retry }`. `delayMs` waits after the last change before it saves, and `failures: 'state'` leaves the message to the caller. |
| `defineUserTab`, `visibleUserTabs`, `GENERIC_USER_TABS` | The tabs of the user page, with a leaf and a module. `ConsoleApp` prop `userTabs` adds tabs after `GENERIC_USER_TABS`. |
| `EnvironmentBadge`, `ReleaseToast`, `useTenantSwitch` | Header parts. The environment badge is a coloured pill with the environment. The version and the release id of the server stamp (`me.version`, `me.release`) are its title and hidden text. The release toast is persistent and has a Reload action. It compares the release that `consolePreset` of `build` stamps into the bundle (`import.meta.env.LW_RELEASE`) with the server release: the last `x-lw-release` answer header, else `me.release`. It shows while the two differ, a rollback too, so a stale bundle that loads after a deploy shows it at once. A `dev` bundle (a dev server or no stamp) shows nothing (`isBundleStale`). The tenant switcher shows when the app gives `tenants` (`{ list, switchTo }`) with two or more tenants. |
| `ImpersonationBanner` | Shows over every page while `me.actor.impersonatorId` is set. With the `auth` module its button posts `/impersonate/stop`, then reads `me` again. |
| Shell layout | The sidebar is dark in both modes by default and shows the brand with a round mark. Its colours are the `--lw-sidebar-*` variables of the theme CSS: `background`, `foreground`, `strong`, `muted`, `border`, `hover`, `active`, `pressed`, `accent` and `scrollbar`. A theme sets them with `sidebar` of `defineTheme`. The header shows the breadcrumb (sidebar group, top entry, page title), the header items, the page counters, the last update time, the tenant switcher, the refresh button, the environment pill and the theme switch. The page body opens with the page title as `h1`. The console sizes follow the default theme: 12 px radius for controls and sidebar entries, 20 px radius and a soft shadow for cards, 48 px grid rows and grid headers of 12 px at weight 600. Under 1024 px the sidebar is a drawer: the menu button of the header opens it, and a link, its close button, the scrim or Escape closes it. The leave guard asks before a link leaves a dirty form. A table scrolls inside its card, so the page never scrolls sideways. `CONSOLE_CSS` also sets the margin, the ground and the font of `body`, so the console owns the page. A form (`Form`, `.lw-console-form`) lays its fields out in a grid of 240 px columns, and in a card it takes the card width. |
| `ThemeSwitch` | System, light or dark. It sets `data-theme` on `<html>` (none for system) and keeps the choice in the browser's `localStorage` key `lw-console-theme`. |
| Page error boundary | A page that throws shows the crash screen in the page frame, with "Try again" and a link to the start page. The sidebar and the header stay. A new path resets the boundary. |
| `createStaleBundleReload`, `isStaleChunk` | A page whose lazy chunk is gone after a deploy reloads the tab once. Vite's `vite:preloadError` event does the same. The reload loads `<path>?b=<ms>` with `location.replace`, and `arm()` removes `b` from the address bar. A `sessionStorage` flag allows one reload per tab until a document lives 15 s, so a broken deploy cannot loop. It runs on `createStaleReload` of `ui`. The test hook `navigate(url)` replaces the load. |

`createConsoleClient({ baseUrl, fetch, headers, cookies, csrf })` is the HTTP client of every console page.
Each `POST`, `PUT`, `PATCH` and `DELETE` repeats the `__Host-lw_csrf` cookie in `x-csrf-token`, so
the double-submit check of `http` passes. `cookies` (default `document.cookie`) and `csrf` (default
`CONSOLE_CSRF`) change where the token comes from.

`request<ConsoleFile>(method, path, { as: 'file' })` reads a file answer, such as a CSV export,
in place of JSON. The `ConsoleFile` is `{ name, type, blob }`: the file name of the
`content-disposition` header (`filename*` first, else `filename`, else null), the `content-type`
(default `application/octet-stream`) and the body. `await file.blob.text()` reads a text file. The
request sends `accept: */*`, and it records the release and the 401 and throws a refusal as a JSON
request does.

`ConsoleApp` props of the shell rules: `onUnauthorized` (called once on the first 401 of any console
call, after the signed-out screen shows at once; the client tells the app through
`client.onUnauthorized(listener)`), and `staleBundle` (a `createStaleBundleReload()` instance, or
`false` to turn the reload off). The prop `release` is removed: `ConsoleApp` throws when it gets it.

### Cell kinds

A `GridColumn` with `kind` renders `row[key]` this way (`formatCell` and `renderCell` give the
same rules to a page). A blank value shows `-`. `number`, `percent` and `money` align to the end.

| Kind | Cell | `cell` options |
|---|---|---|
| `text` | the text; an object as JSON | |
| `number` | `Intl.NumberFormat`, 0 to 2 decimals | `digits`, `locale` |
| `percent` | a ratio as a percent (0.25 is 25.0%) | `digits` (default 1) |
| `money` | a number or a decimal text, with the currency | `currency` (a code or `(row) => code`), `detail(row)` (a tooltip on hover, focus and tap, such as the fee) |
| `date`, `datetime` | `Intl.DateTimeFormat`, medium date, short time; the exact time with its zone in a tooltip | `timeZone` (in a `DataGrid`, default `useTimeZone()` of `@launchwrighthq/ui/react`; in `formatCell` and `renderCell`, default UTC) |
| `relative` | `RelativeTime` of the ui kit | `now` |
| `id` | the first 4 and the last 4 characters (`shortId`, `0190…beef`), the full id as the title | |
| `copy` | the text and a copy button | `onOpen(row)` makes the text a button that opens the row |
| `tag` | one tag chip per value; a list or one value, blank for an empty list | |
| `link` | a router link for a path that starts with `/`, else a new tab | `href(row)` |
| `status` | a `StatusBadge` | `tone(value)` |
| `boolean` | "Yes" or "No" (labels `console.cell.yes` and `.no`) | |
| `json` | JSON in a code element | |

The kit uses the components of `@launchwrighthq/ui/react` and the `--lw-*` variables. Load the
theme CSS once. Each console component imports the CSS file of its part, such as `grid.css` for
`DataGrid`, and `ConsoleApp` imports the parts `sidebar`, `shell`, `page`, `read` and `screen`. A
page can use a class of those five parts with no import. The rules sit in the cascade layer
`components.lw-console`, after the kit, so an unlayered rule of the product wins over them.
`CONSOLE_CSS` joins every part in no layer, for a page with no bundler.

To change a rule, edit the part `src/react/services/<part>-css.mts` and run
`pnpm --filter @launchwrighthq/console console-css`. It writes `src/react/services/css/<part>.css`.
Never edit a CSS file by hand. `console-css --check` lists the stale files. A new part goes into
`CONSOLE_CSS_PARTS` of `css.mts`, and each component that names its classes imports its file.
`tests/guards/console-css.test.mts` fails on a stale file and on a missing import. A token rule on
a kit control goes into `PAGE_KIT_CSS`, in the kit layer, so a state of the control wins over it.

Each control row wraps on a narrow screen, the tools of the grid toolbar included. A table cell
never wraps: it clips with an ellipsis. A scroll box (`.lw-console-scroll`, and a bare table
under 1024 px) is `position: relative`, so an absolute child stays inside it.

`@launchwrighthq/console/react` imports no file of `@launchwrighthq/analytics`. A project
without that optional peer type-checks the console pages with no declaration of its own, and
the Online page registers only when `analytics` is installed.

## Server

`consoleRoutes(app, { extensions })` gives the module routes under `/v1/console`. Call it after
`app.boot()`. Every endpoint is an `endpoint()` of `api`, so the permission, the input check, the
audit row and the catalogue entry come from there. A refusal `LaunchwrightError` of a module (for
example `rbac.role.exists`) becomes 400, 403, 404 or 409 with the same code, by the last part of
the code (`refusing` of `services/refusals.mts`).

| Id | Route | Leaf |
|---|---|---|
| `console.me` | `GET /me` | `console.enter` |
| `console.preferences.get`, `.put` | `GET`, `PUT /preferences/:key` | `console.enter` |
| `console.roles.list`, `.create`, `.grant`, `.revoke`, `.delete` | `/roles` | `roles.read`, `roles.write` |
| `console.admins.list`, `.assign`, `.unassign` | `/admins` | `roles.read`, `roles.assign` |
| `console.audit.list` (`auditConsole`) | `GET /audit` | `audit.read` |
| `console.audit.filters` (`auditConsole`) | `GET /audit/filters` | `audit.read` |
| `console.settings.list`, `.set`, `.reset`, `.history` | `/settings` | `console.settings.read`, `console.settings.write` |
| `console.keys.list`, `.create`, `.revoke` | `/api-keys` | `console.keys.read`, `console.keys.write` |
| `console.approvals.*` (`approvalsConsole`) | `/approvals`, `/approvals/count`, `/approvals/:id` (`approvals.read`), `/approvals/kinds` (`console.enter`), `/approvals/:id/review` (`approvals.review`) | see the paths |
| `console.tenancy.domains.*` (`tenancyConsole`) | `/domains`, `/domains/:id/verify`, `/domains/:id/remove` | `tenancy.domains` |
| `console.tenancy.tenants.*` (`tenancyConsole`) | `/tenants`, `/tenants/:id` (`tenancy.read`, `tenancy.write`), `/tenants/mine` (`console.enter`, for the tenant switcher) | see the paths |
| `console.analytics.*` | `/online` | `console.analytics.read` |
| `console.queue.jobs.list`, `.kinds`, `.figures`, `.jobs.get` (`queueConsole`) | `GET /queue/jobs`, `/queue/kinds`, `/queue/figures`, `/queue/jobs/:id` | `console.queue.read` |
| `console.queue.jobs.cancel`, `.pause`, `.resume`, `.replay`, `.release` (`queueConsole`) | `POST /queue/jobs/:id/<action>` with `{ reason? }` | `console.queue.write` |
| `console.queue.effects.escalated` (`queueConsole`) | `GET /queue/effects/escalated` | `console.queue.read` |
| `console.queue.effects.decide` (`queueConsole`) | `POST /queue/effects/:id/decide` with `{ decision, reason, result? }` | `console.queue.write` |
| `console.auth.*` (`authConsole`) | `/users`, `/users/:id` (`users.read`), `/sessions`, `/sessions/:id/revoke` (`console.enter`, `auth.revoke` for another user), `/impersonate` (`auth.impersonate`), `/impersonate/stop` | see the paths |
| `console.webhooks.*` (`webhooksConsole`) | `/webhooks`, `/webhooks/:id`, `/webhooks/:id/delete`, `/webhooks/:id/rotate`, `/webhooks/:id/deliveries`, `/webhooks/deliveries/:id/resend` | `webhooks.read`, `webhooks.write` |
| `console.notify.*` (`notifyConsole`) | `/notifications/definitions`, `/notifications/preferences`, `/notifications/inbox`, `/notifications/inbox/:id/read`, `/notifications/deliveries` | `notify.read`, `notify.send` |
| `console.payments.*` (`paymentsConsole`) | `/payments`, `/payments/orders`, `/payments/orders/:id`, `/payments/entitlements` (`payments.read`), `/payments/:id/refund` (`payments.refund`) | see the paths |
| `console.telegram.*` (`telegramConsole`) | `/bots`, `/bots/:id`, `/bots/:id/disable`, `/bots/:id/menu-sync`, `/bots/:id/webhook` (`telegram.bots.read`, `.write`) | see the paths |
| `console.userbots.*` (`userbotsConsole`) | `/userbots`, `/userbots/sign-in`, `/userbots/sign-in/:id/code`, `/userbots/sign-in/:id/password`, `/userbots/:id`, `/userbots/:id/test`, `/userbots/:id/enable`, `/userbots/:id/disable` (`userbots.read`, `userbots.write`, from a global role or the default tenant) | see the paths |
| `console.llm.*` (`llmConsole`) | `/llm/calls` (`llm.calls.read`), `/llm/prices` (`llm.prices.read`, `llm.prices.write`), `/llm/prompts`, `/llm/prompts/versions` (`llm.prompts.read`, `llm.prompts.write`) | see the paths |

Each module README has the exact table of its extension (section Console).

`GET /settings/:key/history?limit=50` (`console.settings.history`, `console.settings.read`) lists
the audit rows of one key, newest first: the global, machine and custom scope rows, and the rows
of the actor's tenant, never the rows of another tenant.

`GET /me` gives `{ actor, permissions, tenant, environment, version, release, modules }`. `version`
and `release` come from config section `stamp`. `permissions` are
the leaves of the user in the actor's tenant; the owner and a system actor hold every leaf; a key
or token with scopes gives the scopes that the user holds. `modules` are the providers that bound
a token, plus config `console.modules`. A module of `MOUNTED_ONLY_MODULES` (`queue`) is in the list
only when its extension is mounted.

Leaves of the module: `console.enter`, `console.settings.read`,
`console.settings.write`, `console.keys.read`, `console.keys.write`, `console.analytics.read`.
`queueConsole` registers `console.queue.read`, `console.queue.write` and `console.queue.system`.

## Tables

| Key | Default name | Tenant | Content |
|---|---|---|---|
| `preferences` | `console_preferences` | yes | `user_id`, `key`, `value` (JSON), `updated_at`; unique on `(tenant_id, user_id, key)` |

## Config keys

Section `console`:

| Key | Default | Meaning |
|---|---|---|
| `release` | refused | Removed. Boot fails with the key `console.release`: `me` gives the release id of config section `stamp`, and the `http` module sends it in `x-lw-release`. |
| `environment` | the app env | The name on the environment badge. `production` is red. |
| `host` | none | The host of the operator console. A console kind may not take it as its own host (`console.kind.host`). |
| `modules` | `[]` | More installed modules, for pages of a module that has no provider yet. |
| `preferences.maxBytes` | `16384` | The largest saved preference, as JSON. |
| `queue.resultMaxBytes` | `65536` | The largest result that an operator saves with a confirmed effect, as JSON. A larger one gives `console.queue.result.size`. |
| `settings.auditActions.set`, `settings.auditActions.reset` | `console.settings.set`, `console.settings.reset` | The audit actions of a settings change and a settings reset, for example `config.set` and `config.reset`. |
| `routes.prefix`, `routes.disable`, `routes.replace` | none | Moves (the prefix replaces `/v1`), turns off or replaces a route by id. |
| `routes.auth` | none | The auth methods of the route group, for example `session`. |

A bad key fails `app.boot()` with `BootError` that names the key, for example
`console.preferences.maxBytes`. The provider requires `db`, `http`, `rbac`, `audit`, `config` and
`api`.

## Tenant console

The tenant console is the same page tree, built with the tenant flag and the bundle guard:

```ts
// apps/console/vite.tenant.config.ts
import { consolePreset } from '@launchwrighthq/build';
import { tenantConsole } from '@launchwrighthq/console/vite';
import { defineConfig, mergeConfig } from 'vite';

export default defineConfig(mergeConfig(consolePreset({ outDir: 'dist-tenant' }), tenantConsole({ forbid: [/\/src\/pages\/platform\//] })));
```

`tenantConsole()` defines `__LW_CONSOLE_TENANT__` as true. The catalogue then skips the dynamic
import of the platform pages, so the build has no chunk for them. `bundleGuard({ forbid })` fails
`vite build` when any chunk carries a forbidden module, and names each module and its chunk.
Render the tenant console with `<ConsoleApp tenant pages={...} />`.

## Console kinds

A console kind is a second console audience, for example `partner`. The module that owns the
audience registers the kind. The console imports no such module: it reads each kind from
`CONSOLE_KINDS`, which `consoleProvider` binds.

```ts
app.get(CONSOLE_KINDS).register({
  kind: 'partner',
  prefix: '/partner-console',
  operatorPrefix: '/console/partners',
  auth: 'session',
  audience: 'partner',
  host: 'partners.example.com',
  paths: ['/auth/console/partner/'],
  leaves: () => partnerLeaves(),
  session: (ctx) => partnerScope(ctx),
  org: (ctx, slug) => partnerBySlug(slug),
  feature: (partner, name) => partner.switches[name] === true,
  cache: app.get(CACHE),
});
```

- `register` throws `console.kind.invalid` for a bad name or prefix, `console.kind.duplicate` for
  a second kind of one name, and `console.kind.host` for a host that equals config `console.host`
  or the host of another kind. A host without a port matches every port.
- `session(ctx)` gives the scope of the signed-in member (`org`, `actorId`, `accountId`,
  `permissions`), or null.
- `org(ctx, key)` gives the organisation of the operator route parameter (`param`, default
  `slug`), or null.

### Twin routes

A twin route is one handler at two paths: `/v1/<prefix><path>` for the member, and
`/v1/<operatorPrefix>/:slug<path>` for an operator.

```ts
const twin = twinEndpoints<Partner>();
const listLinks = twin({ id: 'links.list', summary: 'List the links', input, output, handle: ({ input, scope }) => links(scope, input) });
const table = twinRoutes(app, { kind: 'partner', module: 'partners' }, (t) => {
  t.mountTwin('/links', listLinks, { leaf: 'links.read', operator: 'partners.read' });
  t.mountTwin('/broadcasts', listBroadcasts, { leaf: 'broadcasts.read', operator: 'partners.read', feature: 'broadcasts' });
});
```

| Step | Member route | Operator route |
|---|---|---|
| Who | `session(ctx)`; null gives a bare 401 `auth.required` | the RBAC leaf `operator`, then `org(ctx, slug)`; null gives 404 |
| Leaves | the member must hold `leaf` (403 `api.permission.denied`) | the scope holds every leaf of `leaves()` |
| Scope | `operatorView: false`, the member as actor | `operatorView: true`, the operator as actor and account |
| Feature | `feature(org, name)` false gives 404 `http.not_found` | answers |

- The route ids are `console.<kind>.<id>` and `console.<kind>.operator.<id>`. The member routes
  take `auth` and `audience` of the kind. The operator routes take config `console.routes.auth`.
- With `cache`, a GET answer stays 60 s (`cacheTtlMs`) per scope (organisation, actor, account,
  side and leaves) and per query. A write through any other method stamps the organisation, so the
  next read misses. A write outside a twin route calls `stampTwinScope(cache, kind, orgId, now)`.
- A route with `feature` on a kind without `feature()` throws `console.twin.feature`. An input
  that holds the field of the route parameter throws `console.twin.param`.

### Host rule

`consoleProvider` adds `consoleHostGate` to `HTTP_MIDDLEWARE`. With the `host` of a kind set:

- A route under the kind prefix answers 404 on any other host.
- On the kind host, a handler route answers only under the kind prefix or a `paths` entry. An
  entry that ends in `/` is a prefix. A page route and a request with no route (the bundle files)
  pass.
- `/mcp` and the OAuth metadata documents answer on each console host (`console.host` and every
  kind host), and 404 on any other host.

### Pages and the shell

- `consolePage({ kinds: ['partner'] })` mounts a page in the partner console only. A page without
  `kinds` is an operator page. `feature` names a switch of `me.features`: the page mounts only
  while it is on.
- `<ConsoleApp kind="partner" groups={['overview', 'grow', 'audience', 'money', 'setup']} />` mounts
  the pages of the kind, with the sidebar groups in that order.
- A user with no page at `/`, for example a member without `overview.read`, lands on the first
  sidebar entry (`landingPath`). The history entry is replaced.
- `me` of a kind may carry `kind`, `features` and `loginAs` (`{ org, operator }`). With `loginAs`,
  the banner says whose console it is and who is in it. Its End button runs the sign-out call and
  closes the window.

### The enter route

`enter` turns on the route of a magic link, `https://<host>/enter#t=<token>`:

```tsx
const auth = createConsoleSignInClient({ baseUrl: '/auth/console/partner' });
<ConsoleApp kind="partner" pages={pages} signIn={false} enter={{ client: auth }} signOut={{ client: auth }} />;
```

The route reads the token from the fragment, so it never reaches a server log. It clears the
fragment from the address bar, then posts `{ token }` once to `<baseUrl>/enter`. No token and
every refusal draw one screen, "Link is expired", with "Go home" (`home`, default `/`).

A good token opens the page to come back to, else `/`:

- `next` of the enter address, such as `/enter?next=%2Foauth%2Fauthorize%3Fstate%3Ds1#t=<token>`.
- Else the page that the signed-out screen remembered. A console with `enter` and `signIn={false}`
  keeps that page in `localStorage` (`RETURN_KEY`) for 15 minutes, and the enter route spends it
  once. A link from a bot or a mail knows no page, so the person still comes back.
- Only a path of the console counts. `//host`, `https://host` and the enter path open `/`.

`returnStore` replaces `localStorage`, and `null` keeps no page. `returnPath(search, enterPath)`
gives the page that the route opens.

### The bundle of a kind

One allow list of page folders per kind, `console-kinds.json` beside the Vite config of the
console app, feeds the build and the lint:

```json
{ "partner": ["./src/pages/partner/", "/partners/ts/src/console/partner/"] }
```

An entry that starts with `./` is a folder of the app. Any other entry is a path part, so the pages
of a package count in a workspace and in `node_modules`.

- `lw console build --kind partner [--app apps/console] [--out dist-partner]` runs `vite build` of
  the app with `consoleKind({ kind })` into `dist-<kind>`. A build failure exits 1 with
  `console.build.failed`.
- `consoleKind({ kind })` defines `__LW_CONSOLE_KIND__`, so `pageDiscovery()` takes only the page
  files of the kind folders, and adds `kindGuard`. The guard fails `vite build` when a chunk holds
  code of a `*.page.tsx` file outside the folders of the kind, and names each file.
- `sideEffects` of the package names `**/*.css` only, so the generic pages of the console leave a kind bundle
  that does not call `genericPages()`.
- The ESLint rule `imports` of `consoleKindsPlugin` reports a file in the folders of a kind that
  imports a page outside them. An operator page may import a kind page.

```js
// eslint.config.mjs of the project
import { consoleKindsPlugin } from '@launchwrighthq/console/vite';
export default [{ files: ['apps/console/src/**/*.tsx'], plugins: { 'console-kinds': consoleKindsPlugin }, rules: { 'console-kinds/imports': ['error', { root: 'apps/console' }] } }];
```

## Demo build

`lw example build <name>` of `build` builds the console of an example entry (kind `console`) as a
static site on recorded data. The adapter is the default export of `@launchwrighthq/console/example`:

- `routes({ root, entry })` loads the app of the entry in Node through Vite: the module script of
  its `index.html`, with `react-dom/client` replaced by a stub that keeps the rendered element.
  The `pages`, `kind` and `tenant` props of that element give the sidebar links of an operator
  with every leaf, module and switch (with each `?tab=` link), then one UI elements page per
  story group. A link with a path param is left out. An app that does not load in Node fails with
  `console.example.routes`; one that renders no element with `pages` fails with
  `console.example.app`.
- `viteConfig({ root, entry, fixturesDir, base })` gives the app folder as the Vite root, the
  `runner` config loader and the `consoleDemo({ base, fixtures })` plugin. It reads every `*.json`
  file of `fixturesDir` (`console.example.fixtures` for a missing or empty folder, or a file that is
  not JSON; `http.demo.fixture` for a file of the wrong shape).

`ConsoleApp` imports `demo-hook.mts`, whose `demoEntry` is null, so a normal bundle holds no demo
code. `consoleDemo` replaces that file with an import of the demo chunk and defines
`__LW_CONSOLE_DEMO_DATA__` (the base and the fixtures) and an empty `LW_RELEASE`, so no release
banner shows. In a demo build, `ConsoleApp` renders the project props with these changes:

- The client is `createConsoleClient({ fetch: demoFetch(fixtures) })` of `@launchwrighthq/http/demo`.
  A write gets its recorded answer and changes the lists in memory, and a reload restores the
  fixtures. A write with no recording answers 501 `http.demo.no_recording`, and the page shows
  the error of a failed write.
- The history is `createBrowserHistory(window, { base })`. Copy `index.html` to `404.html` on a
  static host, so a deep link opens the app.
- No sign-in or enter route and no stale bundle reload. The recorded `me` signs in the operator.
  Sign-out opens the first page.
- A banner over the shell: "Example with sample data. Changes stay until you reload.", with a link
  to the docs (`DEMO_DOCS_URL`). The labels are `console.demo.banner` and `console.demo.docs`.
- The top entry `ui-elements` (label `console.nav.uiElements`): one page per story group of
  `@launchwrighthq/ui/react/stories` and of `@launchwrighthq/console/react/stories`, at
  `/ui-elements/<group>`, each a tab with an icon of its
  own. Each page shows a card
  per story with the component at its defaults and at each preset. An action gets an empty
  function, and an overlay story (a boolean `open` control) renders closed, so its trigger opens
  it. A story that throws shows `console.elements.failed` in its cell, and the other cells stay.
  A new story shows with no page change.

## Drivers

The module has no driver kind.

## Example

```ts
// apps/api/src/server.mts
import { approvalsConsole } from '@launchwrighthq/approvals/console';
import { consoleProvider, consoleRoutes } from '@launchwrighthq/console';

const app = createApp({
  providers: [dbProvider, httpProvider, rbacProvider, auditProvider, configProvider, apiProvider, approvalsProvider, consoleProvider],
  config: { db: { url }, console: { routes: { auth: 'session' } } },
});
await app.boot();
entries.node(buildHonoApp(app, [table, consoleRoutes(app, { extensions: [approvalsConsole] })]), 3000);
```

```tsx
// apps/console/src/main.tsx
import '@launchwrighthq/theme-default/theme.css';
import { ConsoleApp, genericPages } from '@launchwrighthq/console/react';
import { createRoot } from 'react-dom/client';
import * as articles from './pages/articles.page.tsx';

void genericPages().then((generic) => {
  createRoot(document.getElementById('root')!).render(<ConsoleApp pages={[...generic, { page: articles }]} brand="Acme" />);
});
```

## User data

`console_preferences` keys rows by `user_id` and holds the console settings of an operator (a
key and a value), and no personal column.

## Tests

`pnpm --filter @launchwrighthq/console test` runs two Vitest projects. `node` runs the endpoints
on PGlite with the real `rbac`, `audit`, `config`, `api` and `analytics` providers (the tests of
the module extensions live in each module, on `@launchwrighthq/console/testing`), and runs real `vite build`s of `fixtures/console-app` (the real page tree) as
the platform console and as the tenant console, of `fixtures/leaky-app`, which must fail
the guard, and of `fixtures/discovery-app`, whose page files reach the bundle through
`pageDiscovery()` with no list of them. It also builds `fixtures/console-app` with and without
`consoleDemo`, and loads `tests/support/example-app` in Node for the example routes. `dom` renders the shell with React Testing Library in jsdom for an operator with and
without leaves, the DataGrid URL state and the kit.

## Links

- Reference: [console](../../docs/site/reference/modules/console.md).
- Guide: [Console Pages](../../docs/site/basics/console-pages.md).
