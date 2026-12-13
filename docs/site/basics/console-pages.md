---
title: Console Pages
sources:
  - modules/console/README.md
  - modules/console/ts/src/config.mts
  - modules/console/ts/src/routes.mts
  - modules/console/ts/src/react/services/page.mts
  - modules/console/ts/src/react/services/route-table.mts
  - modules/console/ts/src/react/services/endpoint-grid.tsx
  - modules/console/ts/src/react/services/data-grid.tsx
  - modules/console/ts/src/react/services/grid-columns.tsx
  - modules/console/ts/src/react/services/app.tsx
  - modules/console/ts/src/react/services/header-items.tsx
  - modules/console/ts/src/react/services/sign-out.tsx
  - modules/console/ts/src/react/services/sign-in.tsx
  - modules/console/ts/src/audit/http/audit.mts
  - modules/console/ts/src/console/shared/audit.page.tsx
  - modules/console/ts/src/testing/index.mts
  - modules/ratelimit/ts/src/console/index.mts
  - modules/rbac/ts/src/services/registry.mts
  - playground/apps/api/src/permissions.mts
  - playground/apps/console/src/console.tsx
  - playground/apps/console/src/main.tsx
  - playground/apps/console/src/pages/notes.page.tsx
synced:
  commit: 1eb258545
  hash: sha256:1ae8c1c24596fb3e3cb29974a6ed6cade2eed55cdfafd28536d370aeef196137
---

# Console Pages

- [Introduction](#introduction)
- [Declaring Permissions](#declaring-permissions)
- [Writing a Page](#writing-a-page)
  - [The Page Meta](#the-page-meta)
  - [Navigation](#navigation)
  - [Section Tabs](#section-tabs)
  - [Bulk Actions](#bulk-actions)
  - [Pages for One Console](#pages-for-one-console)
- [Giving the Page Data](#giving-the-page-data)
  - [The Console Endpoint](#the-console-endpoint)
  - [Mounting the Routes](#mounting-the-routes)
- [Listing the Pages](#listing-the-pages)
  - [Finding Pages by File Name](#finding-pages-by-file-name)
  - [Replacing a Generic Page](#replacing-a-generic-page)
  - [Redirects](#redirects)
- [Signing In](#signing-in)
- [Header Items and Signing Out](#header-items-and-signing-out)
- [The Audit Page](#the-audit-page)
- [The Queue Page](#the-queue-page)
- [How the Console Hides Pages](#how-the-console-hides-pages)
- [The Tenant Console](#the-tenant-console)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The console is the operator UI of a project: a React single-page app with no server rendering. The
`console` module gives the shell, the data grid, the forms and the generic pages for users, roles,
audit, settings and more. Your project adds pages for its own data. A page file exports `meta` and
a component. The shell builds the sidebar and the route table from the `meta` of all pages and the
permission leaves of the signed-in operator. A page whose leaf the operator does not hold is in
neither one. This page adds an episodes page to the console of the `podcasts` project.

## Declaring Permissions {#declaring-permissions}

A page names the permission leaf that opens it. Declare the leaves of your area in the
`permissions.mts` of its domain module, and export them from the module's entry file. The
playground declares `notes.read` and `notes.write` the same way, in its `notes` module:

```ts
// apps/api/src/modules/episodes/permissions.mts
import { definePermissions } from '@launchwrighthq/rbac';

export const episodesPermissions = definePermissions('episodes', ['read', 'write', 'publish']);
```

The app's `apps/api/src/permissions.mts` takes the set from the entry file, and the app provider
registers it, as [Guards](guards.md#declaring-permission-leaves) shows. An
operator needs `console.enter` to open the console at all. The owner role holds every leaf.

## Writing a Page {#writing-a-page}

A page file lives in `apps/console/src/pages/` and ends in `.page.tsx`. `consolePage()` checks the
meta. It throws for a path that is not `/a/b/:id` and for a permission that is not a leaf such as
`area.verb`. The episodes page shows the grid of the `podcasts` episodes:

```tsx
// apps/console/src/pages/episodes.page.tsx
import { consolePage, EndpointGrid } from '@launchwrighthq/console/react';

export const meta = consolePage({
  path: '/episodes',
  permission: 'episodes.read',
  nav: { group: 'content', label: 'Episodes', icon: 'file', order: 10 },
});

interface Row {
  id: string;
  title: string;
}

export default function Episodes() {
  return (
    <EndpointGrid<Row>
      id="episodes"
      label="Episodes"
      module="app"
      path="/episodes"
      rowKey={(row) => row.id}
      columns={[
        { key: 'title', label: 'Title', sortable: true },
        { key: 'id', label: 'Id', kind: 'id' },
      ]}
    />
  );
}
```

`EndpointGrid` reads one console endpoint. It turns the state of the grid into the query and
shows the rows. The grid keeps the page, the size and the sort in the URL, and it saves the column
order and widths for each operator. The grid sits in a card with its toolbar and pager. A table
that is wider than the screen scrolls inside the card, so the page never scrolls sideways.

The toolbar holds one compact control per filter. A text filter shows its label as the
placeholder, and the label stays for screen readers. "Columns" opens the column menu as a popover.
The pager shows the row range, such as `1 to 25 of 240`, and a window of page buttons. An `id`
cell shows the two ends of the id, `0190…beef`, with the full id as its title. Give a row action
`variant="secondary" size="sm"`, or `variant="danger" size="sm"` when it destroys, so the grid
does not fill up with filled buttons.

A page that writes uses `useWrite` and, for a form, `useZodForm` with `Form`. `Form` takes
`actions` (content of the actions row before the submit button, such as a Cancel button),
`className`, `actionsClassName` and `submitWhenClean`. `submitWhenClean={false}` keeps the submit
button off while the form is clean. `useWrite(fn, { key })` runs one call per key at a time, so a
grid with one write per row runs two rows together. `write.isBusy(row.id)` tells which row runs:

```tsx
const publish = useWrite((row: Row) => publishEpisode(row.id), { key: (row) => row.id });
// in a row action:
<Button size="sm" variant="secondary" disabled={publish.isBusy(row.id)} onClick={() => void publish.run(row)}>Publish</Button>
```

### The Page Meta {#the-page-meta}

| Field | Meaning |
|---|---|
| `path` | The route of the page, such as `/episodes` or `/episodes/:id`. |
| `permission` | The leaf that opens the page, or `null` for any operator with `console.enter`. |
| `nav` | The sidebar entry. Without it, the page has a route and no sidebar entry, as a detail page has. |
| `title` | The last item of the header breadcrumb and the `h1` that opens the page. The default is the label of `nav`. A page does not render its own `h1`. |
| `scope` | `both` (default), `platform` or `tenant`. See [The Tenant Console](#the-tenant-console). |

### Navigation {#navigation}

`nav` has `group`, `label`, `icon` and `order`. Pages with one `group` share a sidebar section.
The shell sorts known groups in this order: `overview`, `people`, `access`, `operations`,
`content`, `integrations`, `commerce`, `growth` and `settings`. A group outside the list comes
after them, by name. `order` sorts the entries in a group, smaller first, and defaults to 100.
`label` is a text or a translation key. A detail page, such as `/episodes/:id`, has no `nav`. Link
to it from the grid with `onRowClick` or with a `link` column.

### Section Tabs {#section-tabs}

Pages with one `section` share a tab bar over the page. `tab` gives the label and the place of the
page in the bar. Give `section` and `tab` together:

```tsx
export const meta = consolePage({
  path: '/episodes/:id/:tab?',
  permission: 'episodes.read',
  section: 'Episode',
  tab: { label: 'Details', order: 10 },
});
```

The bar shows the tabs whose leaf the operator holds. Tabs go by `order` (default 100), then by
label. A path that ends in `/:name?` is an optional tab segment: `/episodes/:id/:tab?` answers
`/episodes/e1` and `/episodes/e1/chapters`. `useParams().tab` is absent on the first.

### Bulk Actions {#bulk-actions}

`bulkActions` of a grid adds a check box to each row. Each action is
`{ id, label, permission?, danger?, confirm?(rows), run(rows) }`:

```tsx
<EndpointGrid<Row>
  id="episodes"
  label="Episodes"
  module="app"
  path="/episodes"
  rowKey={(row) => row.id}
  columns={[{ key: 'title', label: 'Title', sortable: true }]}
  bulkActions={[{ id: 'archive', label: 'Archive', permission: 'episodes.write', danger: true, run: archiveEpisodes }]}
/>
```

The selection holds rows across pages, and a change of the filters, the sort or the page size
clears it. The bulk bar shows one button per action whose leaf the operator holds. An action runs
once with every selected row, after its confirm dialog when it has one. On a failure the bar shows
the error and keeps the selection. An operator who may run no action gets no check boxes.

### Pages for One Console {#pages-for-one-console}

A page can belong to a module with `PageEntry`: `{ module: 'auth', page }`. The shell keeps a
page of a module only when the module is installed. A page with no module is a project page and is
always installed.

## Giving the Page Data {#giving-the-page-data}

A console page reads its data from a console endpoint. The grid above calls
`GET /v1/console/episodes`. The project adds that endpoint with a console extension.

### The Console Endpoint {#the-console-endpoint}

An extension is `{ module, permissions?, endpoints(a) }`. `endpoints` adds routes to the console
group. Each route is an `endpoint()`, so the permission, the input check and the catalogue entry
come from the `api` module. The grid sends the query keys `page`, `pageSize`, `sort` and `cursor`,
plus one key for each filter. The default answer shape is `{ rows, total }`:

```ts
// apps/api/src/console/episodes.mts
import { endpoint, z } from '@launchwrighthq/api';
import type { ConsoleExtension } from '@launchwrighthq/console';
import { EPISODES, episodesPermissions } from '../modules/episodes/index.mts';

const Row = z.object({ id: z.string(), title: z.string() });

const listEpisodes = endpoint({
  summary: 'List the episodes for the console',
  input: z.object({
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(200).default(25),
  }),
  output: z.object({ rows: z.array(Row), total: z.number().int() }),
  permission: 'episodes.read',
  async handle({ input, ctx }) {
    return ctx.get(EPISODES).page(input.page, input.pageSize);
  },
});

export const episodesConsole: ConsoleExtension = {
  module: 'episodes',
  permissions: [episodesPermissions],
  endpoints(a) {
    a.get('/episodes', listEpisodes, { id: 'console.episodes.list' });
  },
};
```

`consoleRoutes` registers the `permissions` of an extension, so a leaf that only a console
endpoint uses needs no second registration. The `ratelimit` module gives its console page the same
way, with the leaf `ratelimit.read`.

### Mounting the Routes {#mounting-the-routes}

`consoleRoutes(app, { extensions })` gives the console routes under `/v1/console`. Call it after
`app.boot()`, so `me` sees every installed module. Add its table to the tables of the server:

```ts
// apps/api/src/main.mts
import { consoleRoutes } from '@launchwrighthq/console';
import { episodesConsole } from './console/episodes.mts';

const consoleTable = consoleRoutes(app, { extensions: [episodesConsole] });
const hono = buildHonoApp(app, [table, consoleTable]);
```

Config `console.routes.auth` sets the auth method of the console group. The playground uses
`session`:

```ts
console: { routes: { auth: 'session' } },
```

`GET /v1/console/me` gives `{ actor, permissions, tenant, environment, version, release, modules }`.
The shell reads it to build the sidebar. `version` and `release` come from the config section
`stamp`, and the environment badge shows both. The release toast compares the release of the
console bundle with `x-lw-release` of each answer, so no config key or prop sets a release.

## Listing the Pages {#listing-the-pages}

`ConsoleApp` takes the list of pages. Put the generic pages first and the project pages last.
`genericPages()` loads the pages of the console module. The entry of the `podcasts` console:

```tsx
// apps/console/src/main.tsx
import '@launchwrighthq/theme-default/theme.css';
import { CONSOLE_CSS, ConsoleApp, genericPages } from '@launchwrighthq/console/react';
import { createRoot } from 'react-dom/client';
import * as episodes from './pages/episodes.page.tsx';

document.head.append(Object.assign(document.createElement('style'), { textContent: CONSOLE_CSS }));
const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root element');
const pages = [...(await genericPages()), { page: episodes }];
createRoot(root).render(<ConsoleApp pages={pages} brand="Podcasts" />);
```

Load the theme CSS first and `CONSOLE_CSS` second. The shell has a dark sidebar with the `brand`,
and a header with the breadcrumb, the header items, the environment badge, a refresh button, a
system, light or dark theme switch and a sign-out button. Under 1024 pixels the sidebar is a drawer
that the menu button opens.

`genericPages()` registers a generic page only
when its module is in `me.modules`: the `/audit` page appears when the `audit` module is installed,
and `/roles` appears with `rbac`.

### Finding Pages by File Name {#finding-pages-by-file-name}

The `pageDiscovery()` plugin finds the project pages by the `.page.tsx` suffix, so a new page file
needs no list entry. Add it to the Vite config of the console app, and import `pages` from the
virtual module:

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

createRoot(root).render(<ConsoleApp pages={[...(await genericPages()), ...pages]} brand="Podcasts" />);
```

The plugin reads every file under `src` whose name ends in `.page.tsx`, in nested folders too. A
file with no `meta` or no default component fails the build and names the file. Two files with one
path also fail the build. Declare the virtual module once in `src/vite-env.d.ts`:

```ts
declare module 'virtual:lw-console-pages' {
  export const pages: import('@launchwrighthq/console/react').PageEntry[];
}
```

### Replacing a Generic Page {#replacing-a-generic-page}

A later page with the same path replaces an earlier one. A project page that comes after
`genericPages()` therefore replaces the generic page of that path. Give your own `/users` page
this way and keep the rest.

### Redirects {#redirects}

`consoleRedirects({ from: to })` maps old paths to new ones, so an old bookmark opens the moved
page. Put the redirects last:

```tsx
const all = [...(await genericPages()), ...pages, ...consoleRedirects({ '/shows/:id': '/episodes/:id' })];
```

The target fills the params of the old path, and the query of the old URL stays. The redirect
replaces the history entry, so the Back button skips the old path. The target page checks its own
leaf. `consoleRedirects` throws for a target that does not start with `/`, a target equal to the
old path, a target param that the old path lacks, and a target that another redirect moves again.

## Signing In {#signing-in}

`ConsoleApp` has a sign-in route at `/sign-in`. It calls the routes of the `auth` module on the same
origin, and `auth` sets the session cookie. The operator signs in with a password, then with a TOTP
code or a recovery code when the account has a second factor. The route then opens the `next`
param, else `/`.

The signed-out screen has a "Sign in" button that opens `/sign-in?next=<this page>`. `next` takes
only a path of this console, so `//host` and `https://host` give `/`. A refusal shows one sentence
for each `auth` code, for example wrong credentials or a rate limit. The prop `signIn` takes
`{ path, client }`, and `signIn={false}` turns the route off.

The sign-in route, the signed-out screen, the no-access screen, the failed screen and the wait for
`me` share one frame. It shows the `brand` of `ConsoleApp` as a mark and a name, over a centred
card on a grey ground. The card is 400 px wide, or the screen width less 16 px a side on a phone.

When the password method of `auth` has a `nameDomain`, `GET /auth/options` says
`password: { names: true }`. The first field then takes an email or a user name: it has
`type="text"` and the label "Email or user name". The operator types `admin`, and `auth` signs in
the user of `admin@<nameDomain>`. A wrong name or password shows "The email, the user name or the
password is wrong." A value that is not a user name shows the characters that a name takes.

## Header Items and Signing Out {#header-items-and-signing-out}

`headerItems` puts your own components in the header, before the tenant switcher, in list order.
Give each item an id, an optional leaf and a component:

```tsx
<ConsoleApp
  pages={pages}
  headerItems={[
    { id: 'queue', permission: 'console.queue.read', component: QueueChip },
    { id: 'pause', component: ExecutionPause },
  ]}
/>
```

An item with a leaf shows only to an operator who holds it. Each item has its own error boundary: an
item that throws disappears, the rest of the header stays, and the browser log gets
`console.header.failed` with the id. Two items with one id throw `console.header.duplicate` when the
app starts. Under 1024 pixels the items move to a second row under the bar.

The sign-out button sits after the theme switch. It posts `/auth/sign-out` and then opens the
sign-in route. With `signIn={false}` it shows the signed-out screen and calls `onUnauthorized`. When
the sign-out fails, the page stays and an error toast says why. A project with its own sign-out page
sets `signOut={false}` to remove the button. `signOut={{ client }}` gives the button another
sign-in client, for example one with another `baseUrl`.

## The Audit Page {#the-audit-page}

The audit page `/audit` comes with `auditConsole` of `@launchwrighthq/console/audit`. It pages by
number, 50 rows a page by default. The Time, Actor and Action columns sort on a click of the header,
and the newest row comes first by default. The Actor, Action and Entity filters are menus with the
values of `GET /v1/console/audit/filters`, read once per page view. Their first choice, "Any",
clears the filter. Entity id stays a text filter.

`GET /v1/console/audit` takes `order` (`at`, `-at`, `actor`, `-actor`, `action` or `-action`),
`offset` (0 to 100000) and `q`, a text search. The page has no total, because a count reads every
audit row of the tenant. It offers the next page while a page is full.

The subpath `@launchwrighthq/console/sign-in` exports `createConsoleSignInClient`, `cookieValue` and
their types with no JSX. A package with another JSX setup, such as Solid, or a test imports the
sign-in client from there:

```ts
import { createConsoleSignInClient } from '@launchwrighthq/console/sign-in';
```

## The Queue Page {#the-queue-page}

The queue page `/queue` lists the jobs of the `queue` module by state and kind. A row opens the job
with its payload, result, attempts, lease losses and effects. Over the jobs, the page lists the
escalated effects: `uncertain` effects with no check planned. Mount it with the other extensions:

```ts
import { consoleRoutes, queueConsole } from '@launchwrighthq/console';

const consoleTable = consoleRoutes(app, { extensions: [episodesConsole, queueConsole] });
```

| Action | Takes | Change |
|---|---|---|
| Cancel | `queued`, `failed`, `waiting`, `paused` | The job goes to `cancelled`, and its `notify` event resumes in the same transaction. |
| Cancel | `running` | The worker stops the job at its next heartbeat, and the `notify` event resumes then. |
| Pause | `queued`, `failed`, `waiting` | The job goes to `paused`. |
| Resume | `paused` | The job goes back to the state before the pause. |
| Replay | `dead` | The job goes to `queued` with no attempts. |
| Release | `waiting` after a lease loss with `hold` | The job goes to `queued`. |
| Decide | an `uncertain` effect | The effect goes to `confirmed` or `failed`, and the jobs that wait on it go to `queued`. |

Each action writes an audit row in the same transaction. An action on a state that it does not
take answers 409 `queue.job.state`. The result that an operator saves with a confirmed effect is
`console.queue.resultMaxBytes` (65536) bytes of JSON at most. A larger one fails with
`console.queue.result.size`. The leaves are `console.queue.read`, `console.queue.write` and
`console.queue.system`. `console.queue.system` adds the jobs with no tenant.
[Queues](../digging-deeper/queues.md#operator-controls) explains the states.

## How the Console Hides Pages {#how-the-console-hides-pages}

The sidebar and the routes come from one filter, `buildRouteTable`. A page is in it when three
checks pass: its module is installed, its scope fits the console and the operator holds its
leaf. The shell reads `me` again every 30 seconds (`meIntervalMs`), so a revoked leaf removes a
page from a console that stays open.

> [!WARNING]
> Hiding a page is not access control. The check that counts is the permission of the endpoint on
> the server. Every console endpoint is an `endpoint()` with a `permission`, so a caller who
> guesses the URL still gets 403.

## The Tenant Console {#the-tenant-console}

A product with tenants can give each tenant a console with the tenant pages only. `scope: 'platform'`
marks a page for the operators of the platform. `scope: 'tenant'` marks a tenant-only page. The
tenant console is the same page tree, built with the tenant flag. `tenantConsole()` also keeps the
platform pages out of the bundle, and `bundleGuard` fails `vite build` when a forbidden module is
in any chunk:

```ts
// apps/console/vite.tenant.config.ts
import { consolePreset } from '@launchwrighthq/build';
import { tenantConsole } from '@launchwrighthq/console/vite';
import { defineConfig, mergeConfig } from 'vite';

export default defineConfig(mergeConfig(consolePreset({ outDir: 'dist-tenant' }), tenantConsole({ forbid: [/\/src\/pages\/platform\//] })));
```

Render it with `<ConsoleApp tenant pages={pages} />`.

## Testing {#testing}

`@launchwrighthq/console/testing` boots the console routes on PGlite with the real `rbac`, `audit`,
`config` and `api` providers. `bootConsoleTest({ extensions })` takes your extension. `grant(userId,
leaves)` gives a user a role. `call(user, path)` sends a request as that user. `call(null, path)`
sends no actor. This test checks the permission gate of the episodes endpoint:

```ts
import { bootConsoleTest, type ConsoleTest } from '@launchwrighthq/console/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { episodesConsole } from '../../../src/console/episodes.mts';
import episodesProvider from '../../../src/providers/episodes.provider.mts';

describe('GET /v1/console/episodes', () => {
  let consoleTest: ConsoleTest;

  afterEach(async () => {
    await consoleTest.close();
  });

  it('answers 200 to a holder of the leaf and 403 to others', async () => {
    consoleTest = await bootConsoleTest({ providers: [episodesProvider], extensions: [episodesConsole] });
    await consoleTest.grant('editor', ['episodes.read']);

    expect((await consoleTest.call('editor', '/v1/console/episodes')).status).toBe(200);
    const stranger = await consoleTest.call('stranger', '/v1/console/episodes');
    expect(stranger.status).toBe(403);
    expect(await stranger.json()).toMatchObject({ error: { code: 'api.permission.denied' } });
    expect((await consoleTest.call(null, '/v1/console/episodes')).status).toBe(401);
  });
});
```

`providers` takes the providers of your domain, here the one that binds `EPISODES`. The test
boots the `db`, `http`, `rbac`, `audit`, `config`, `api` and `console` providers itself.

`PreferenceStore.put` and `remove` take an optional `{ tx }` and then run in the transaction of the
caller. See [Joining a Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module console](../reference/modules/console.md): the exports, the generic pages, the kit, the
  endpoints and the config keys.
- [Module rbac](../reference/modules/rbac.md): `definePermissions` and the permission registry.
- [Guards](guards.md), [Validation](validation.md) and [Authorization](../security/authorization.md):
  the pages about leaves and endpoints.
