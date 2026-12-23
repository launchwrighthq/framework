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
  - modules/console/ts/src/react/services/grid-types.mts
  - modules/console/ts/src/react/services/grid-table.tsx
  - modules/console/ts/src/react/services/grid-filters.tsx
  - modules/console/ts/src/react/services/grid-column-menu.tsx
  - modules/console/ts/src/react/services/grid-columns.tsx
  - modules/console/ts/src/react/services/grid-cells.tsx
  - modules/console/ts/src/react/services/grid-pager.tsx
  - modules/console/ts/src/react/services/grid-row-actions.tsx
  - modules/console/ts/src/react/services/grid-toolbar.tsx
  - modules/console/ts/src/react/services/grid-widths.mts
  - modules/console/ts/src/react/services/page-actions.tsx
  - modules/console/ts/src/react/services/sidebar.tsx
  - modules/console/ts/src/react/services/sidebar-entries.tsx
  - modules/console/ts/src/react/services/nav-scroll.mts
  - modules/console/ts/src/react/services/nav-active.mts
  - modules/console/ts/src/react/services/top-entries.mts
  - modules/console/ts/src/react/services/icons.tsx
  - modules/console/ts/src/react/services/page-header.tsx
  - modules/console/ts/src/react/services/filter-chips.tsx
  - modules/console/ts/src/react/services/form-layout.tsx
  - modules/console/ts/src/react/services/form-dialog.tsx
  - modules/console/ts/src/react/services/data.mts
  - modules/console/ts/src/react/services/date-field.tsx
  - modules/console/ts/src/react/services/json-editor.tsx
  - modules/console/ts/src/react/services/phone-preview.tsx
  - modules/console/ts/src/react/services/widgets.tsx
  - modules/console/ts/src/react/services/widget-frame.tsx
  - modules/console/ts/src/react/services/bar-list.tsx
  - modules/console/ts/src/react/services/world-map.tsx
  - modules/console/ts/src/react/services/world-map-bubbles.tsx
  - modules/console/ts/src/react/services/world-map-zoom.tsx
  - modules/console/ts/src/console/platform/online.page.tsx
  - modules/console/ts/src/console/shared/realtime-overview.tsx
  - modules/console/ts/src/analytics/http/analytics.mts
  - modules/console/ts/src/react/services/audience-cards.tsx
  - modules/console/ts/src/services/info.mts
  - modules/ui/ts/src/react/services/section-head.tsx
  - modules/console/ts/src/react/services/app.tsx
  - modules/console/ts/src/react/services/header-items.tsx
  - modules/console/ts/src/react/services/sign-out.tsx
  - modules/console/ts/src/react/services/sign-in.tsx
  - modules/console/ts/src/audit/http/audit.mts
  - modules/console/ts/src/services/console-kinds.mts
  - modules/console/ts/src/services/twin.mts
  - modules/console/ts/src/services/host-gate.mts
  - modules/console/ts/src/vite/services/kinds.mts
  - modules/console/ts/src/react/services/enter.tsx
  - modules/console/ts/src/react/services/enter-return.mts
  - modules/console/ts/src/console/shared/audit.page.tsx
  - modules/console/ts/src/testing/index.mts
  - modules/ratelimit/ts/src/console/index.mts
  - modules/rbac/ts/src/services/registry.mts
  - playground/apps/api/src/permissions.mts
  - playground/apps/console/src/console.tsx
  - playground/apps/console/src/main.tsx
  - playground/apps/console/src/pages/notes.page.tsx
synced:
  commit: 4dd507ed7
  hash: sha256:d2fca2abdf30838bc92a1c39a96e6c1cf427128bfa376131a3a26874c3da8d39
---

# Console Pages

- [Introduction](#introduction)
- [Declaring Permissions](#declaring-permissions)
- [Writing a Page](#writing-a-page)
  - [The Page Meta](#the-page-meta)
  - [The Title Row](#the-title-row)
  - [Counts](#counts)
  - [Navigation](#navigation)
  - [Icons](#icons)
  - [Section Tabs](#section-tabs)
  - [Bulk Actions](#bulk-actions)
  - [Pages for One Console](#pages-for-one-console)
- [The Data Grid](#the-data-grid)
  - [Column Widths and Cells](#column-widths-and-cells)
  - [Person, Time and State Cells](#person-time-state-cells)
  - [Row Actions](#row-actions)
  - [Search and Page Size](#search-and-page-size)
  - [Filter Chips](#filter-chips)
  - [Filter Types](#filter-types)
  - [The Column Menu](#the-column-menu)
  - [Height, Totals and the Open Row](#grid-height-totals)
  - [Rows Without an Endpoint](#rows-without-an-endpoint)
  - [Loading](#grid-loading)
  - [The Empty Grid](#the-empty-grid)
- [Page Anatomy](#page-anatomy)
  - [The Stat Strip](#the-stat-strip)
- [Forms](#forms)
  - [Create Drawers](#create-dialogs)
  - [Showing a Refusal](#showing-a-refusal)
  - [A Flow With Steps](#a-flow-with-steps)
  - [The Form Layout](#the-form-layout)
  - [Dates](#dates)
  - [Date Ranges](#date-ranges)
  - [JSON Values](#json-values)
  - [The Phone Preview](#the-phone-preview)
- [Dashboard Widgets](#dashboard-widgets)
- [The Sidebar](#the-sidebar)
  - [Parents and Tab Entries](#parents-and-tab-entries)
  - [Groups and Count Badges](#groups-and-count-badges)
  - [Rail Mode](#rail-mode)
  - [The Footer](#the-sidebar-footer)
  - [The Active Item](#the-active-item)
  - [The World Map](#world-map)
  - [The Realtime Page](#the-realtime-page)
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
- [Console Kinds](#console-kinds)
  - [Twin Routes](#twin-routes)
  - [The Host Rule](#the-host-rule)
  - [The Bundle of a Kind](#the-bundle-of-a-kind)
  - [The Enter Route and the Banner](#the-enter-route)
- [The Demo Build](#the-demo-build)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The console is the operator UI of a project: a React single-page app with no server rendering. The
`console` module gives the shell, the data grid, the forms and the generic pages for users, roles,
audit, settings and more. Your project adds pages for its own data. A page file exports `meta` and
a component. The shell builds the sidebar and the route table from the `meta` of all pages and the
permission leaves of the signed-in operator. A page whose leaf the operator does not hold is in
neither one. This page adds an episodes page to the console of the `podcasts` project. The
[Admin example](../examples/index.md) is the console of the playground on sample data, and
[Example Apps](../clients-ui/examples.md) builds the same demo of your own console.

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
  nav: { group: 'engage', label: 'Episodes', icon: 'square-play', order: 40 },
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
order and widths for each operator. A change of `path` or `query` reads again. The grid sits in a
card with its toolbar and pager. A table that is wider than the screen scrolls inside the card, so
the page never scrolls sideways.

The toolbar holds one compact control per filter. A text filter shows its label as the
placeholder, and the label stays for screen readers. "Columns" opens the column menu as a popover.
The pager shows the row range, such as `1 to 25 of 240`, and a window of page buttons. An `id`
cell shows the two ends of the id, `0190…beef`, with the full id as its title. Put the actions of a
row in `rowActions`, as [Row Actions](#row-actions) shows, so the grid does not fill up with
buttons.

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

The `done` option of `useWrite` is the sentence of the toast after a good write, or `false` for
none. A function gets the result and the call arguments, so the sentence can name the row, such
as `done: (result, row) => row.title + ' is published.'`. A refused write shows an error toast.
`toastErrors` turns that toast off for a form that shows the refusal itself, see
[Showing a Refusal](#showing-a-refusal).

### The Page Meta {#the-page-meta}

| Field | Meaning |
|---|---|
| `path` | The route of the page, such as `/episodes` or `/episodes/:id`. |
| `permission` | The leaf that opens the page, or `null` for any operator with `console.enter`. |
| `nav` | The sidebar entry. Without it, the page has a route and no sidebar entry, as a detail page has. `nav.parent` puts the page under a top entry, as a child link. |
| `title` | The last item of the header breadcrumb and the `h1` that opens the page. The default is the label of `nav`, and on a page with tabs the label of its top entry. A page does not render its own `h1`. |
| `description` | One muted line under the title. A text or a translation key. |
| `navTabs` | More sidebar entries of the page, each with a `tab`. See [Parents and Tab Entries](#parents-and-tab-entries). |
| `navCount` | `(client, signal) => Promise<number \| null>`: the count of the badge on the sidebar entry. See [Groups and Count Badges](#groups-and-count-badges). |
| `scope` | `both` (default), `platform` or `tenant`. See [The Tenant Console](#the-tenant-console). |

### The Title Row {#the-title-row}

The shell draws the title row of each page with the kit `SectionHead` at level 1: the title, the
`description` under it, and the buttons of the page on the title line. Give the buttons with
`PageHeader`. They render in the page, so they keep its state and handlers, and a portal draws
them in the title row. `primary` is the main action of the page: a primary button with a leading
icon, the plus by default:

```tsx
import { consolePage, PageHeader } from '@launchwrighthq/console/react';

export const meta = consolePage({
  path: '/episodes',
  permission: 'episodes.read',
  description: 'Every episode of every show, newest first.',
  nav: { group: 'engage', label: 'Episodes', icon: 'square-play', order: 40 },
});

export default function Episodes() {
  return (
    <>
      <PageHeader primary={{ label: 'New episode', onClick: () => openNewEpisode() }} />
      <EpisodesGrid />
    </>
  );
}
```

`PageHeader` takes `title`, `description`, `count` and `countLabel` (see [Counts](#counts)),
`actions` (the other buttons, before the primary one) and `primary` (`{ label, icon?, onClick?, to?, disabled? }`). With `to` and no `onClick`, the
primary button opens that console path. A `title` or a `description` replaces the one of the meta,
for example with the name of the record on a detail page. So a page never draws its title a second
time. `ActionButton` is a kit `Button` with a leading console `icon`, and `PageActions` draws any
children in the title row.

The buttons are centred on the title line. Below 480 pixels of width they move under the title.
Outside the shell, `PageActions` draws its children in place, and `PageHeader` draws the whole
head. A `Card` with a `title` draws its head
with `SectionHead` at level 2, so a card head and the page head share one layout. `SectionHead`
takes `title`, `level`, `description`, `hint`, `status` and `actions`.

### Counts {#counts}

A page passes a number, and the kit draws it in a neutral pill. `count` of `PageHeader` puts the
pill after the title:

```tsx
const { client } = useConsole();
const total = usePoll((signal) => client.get<{ count: number }>('/episodes/count', undefined, signal), 60_000);

<PageHeader count={total.data?.count ?? null} primary={{ label: 'New episode', onClick: () => openNewEpisode() }} />;
```

| `count` | What shows |
|---|---|
| A number, 0 included | The number with digit grouping, such as `1,284`. |
| `null` | A placeholder of the pill size, so the title row does not jump. |
| `undefined` | Nothing. |

Assistive technology reads the count with its unit, "1,284 episodes". The unit is the title in
lower case, or `countLabel`. An item of the kit `Tabs` takes the same `count`, and its tab reads
"Drafts 6":

```tsx
<Tabs
  label="Episode state"
  items={[
    { id: 'live', label: 'Live', count: 1240, content: () => <LiveEpisodes /> },
    { id: 'draft', label: 'Drafts', count: 6, content: () => <DraftEpisodes /> },
  ]}
/>
```

`Count` of `@launchwrighthq/ui/react` draws the same pill in any other place. The number format
follows the locale of the nearest `FactsProvider`, else `en-US`.

### Navigation {#navigation}

`nav` has `group`, `label`, `icon` and `order`, and the optional `parent` and `tab` of
[Parents and Tab Entries](#parents-and-tab-entries). Pages with one `group` share a sidebar section.
The sidebar holds at most 14 top entries of the framework, in four groups (`TOP_GROUPS`):
`overview`, `engage`, `platform` and `setup`. The first group shows no heading. A group of an
older page, such as `content` or `settings`, comes after them, and a group outside every list
comes last, by name. `order` sorts the entries in a group, smaller first, and defaults to 100.
`label` is a text or a translation key. A detail page, such as `/episodes/:id`, has no `nav`. Link
to it from the grid with `onRowClick` or with a `link` column.

### Icons {#icons}

`nav.icon` is a lucide icon name, such as `layout-dashboard`, `users` or `square-play`. The type
`ConsoleIconName` holds the names of `ICON_NAMES`, and the console imports each icon on its own, so
the bundle holds this set only. The old names of `ICON_ALIASES` still work: `alert`, `card`,
`chevron`, `columns`, `dashboard`, `flask` and `refresh` draw the lucide icon they map to. A name
outside the set fails the type check. `consolePage` and `Icon` throw `console.icon.unknown` for
it, and the message names `ICON_NAMES`. Give each top entry an icon of its own: a guard of the
framework fails when two top entries of one console draw one icon.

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
clears it. The bulk bar at the start of the footer shows one button per action whose leaf the operator holds. An action runs
once with every selected row, after its confirm dialog when it has one. On a failure the bar shows
the error and keeps the selection. An operator who may run no action gets no check boxes.

### Pages for One Console {#pages-for-one-console}

A page can belong to a module with `PageEntry`: `{ module: 'auth', page }`. The shell keeps a
page of a module only when the module is installed. A page with no module is a project page and is
always installed.

## The Data Grid {#the-data-grid}

`DataGrid` is the one table of the console. `EndpointGrid` is a `DataGrid` over one console
endpoint, and every framework page draws its tables with one of the two. The class
`lw-console-table` on a hand-made table is deprecated, and a repo guard fails a framework page
that draws one.

### Column Widths and Cells {#column-widths-and-cells}

The grid sizes the columns with a fixed layout. Each column has a minimum by its `kind`: 160 pixels
for `text`, `link`, `copy` and `json`, 120 for `id` and `status`, 128 for `date` and `relative`,
176 for `datetime`, and 96 for the number kinds. A column is never narrower than its header label
and the padding of its header cell, so a header never cuts. The grid reads that padding from the
computed style, so a product CSS that narrows the cells also narrows the minimum. The columns with no `width` share the free width. A `grow` column takes all of
it, and an unsized text or link column stops at 480 pixels:

```tsx
columns={[
  { key: 'title', label: 'Title', grow: true },
  { key: 'show', label: 'Show', width: 200 },
  { key: 'publishedAt', label: 'Published', kind: 'date' },
]}
```

A `date` or `datetime` cell shows the time in the zone of `useTimeZone()`, the zone of the
browser. A column that sets `cell: { timeZone }` uses that zone instead.

A text, id or link cell stays on one line with an ellipsis. A cut cell shows its full value in a
tooltip after 500 milliseconds of hover; a cell that fits shows none. `CellLines` draws two lines,
such as a name over an email, and each line cuts on its own:

```tsx
{ key: 'author', label: 'Author', render: (row) => <CellLines lines={[row.authorName, row.authorEmail]} /> }
```

### Person, Time and State Cells {#person-time-state-cells}

Three cells give a grid the look of the framework pages. `PersonCell` shows the initials (or the
`avatar` image), the name, and the handle or the email under it. `TimeCell` shows a relative time,
such as "5 minutes ago", with the exact time in a tooltip. `StatePill` shows a state as a coloured
pill. Its `tone` is a status tone (`neutral`, `info`, `success`, `warning` or `error`) or `primary`
for the state that matters most. The word carries the meaning, so the colour is never the only
sign:

```tsx
import { PersonCell, StatePill, TimeCell } from '@launchwrighthq/console/react';

columns={[
  { key: 'host', label: 'Host', grow: true, render: (row) => <PersonCell name={row.hostName} handle={row.hostEmail} /> },
  { key: 'state', label: 'State', render: (row) => <StatePill tone={row.state === 'live' ? 'success' : 'neutral'}>{row.state}</StatePill> },
  { key: 'publishedAt', label: 'Published', render: (row) => <TimeCell at={row.publishedAt} /> },
]}
```

A sortable header shows a sort icon: an up and down arrow, or one arrow for the sort that is on.

### Row Actions {#row-actions}

`rowActions(row)` adds a 48 pixel column at the end with a menu button, three dots in a row. Its
header reads "Actions" for screen readers only. The menu opens over the rows below, and the cell
does not cut it. Each action is `{ id, label, danger?, disabled?, confirm?, run }`. A
`danger` action shows in the danger colour, `confirm` asks first, and a failure shows an error
toast:

```tsx
rowActions={(row) => [
  { id: 'publish', label: 'Publish', run: () => publishEpisode(row.id) },
  { id: 'delete', label: 'Delete', danger: true, confirm: { title: `Delete ${row.title}?` }, run: () => deleteEpisode(row.id) },
]}
```

### Search and Page Size {#search-and-page-size}

`search="episodes"` adds a search box with the placeholder "Search episodes". The grid writes the
text to the URL key `q` 300 milliseconds after the last key, and goes back to page 1. Text filters
use the same wait. The endpoint reads `q` like any filter. On the server, `searchWhere(q, fields)`
of `@launchwrighthq/db` matches an id exactly and a text field in part, and drops one leading `@`.

A rows-per-page select sits in the footer, with `pageSizes` (default 10, 25, 50 and 100). The grid
keeps the choice per operator in the preference `grid.<id>.page-size`, so a reload keeps it. Below
1024 pixels the search box and the filters fold into a "Filters" popover.

### Filter Chips {#filter-chips}

A filter of two to four choices is a row of segmented chips. Give it `type: 'chips'`. The chips
come first in the toolbar, and the chip that is on has `aria-pressed`. The empty value is the
choice with no filter, such as "All". Use a `select` filter for more choices:

```tsx
filters={[{ key: 'state', label: 'State', type: 'chips', options: [{ value: '', label: 'All' }, { value: 'live', label: 'Live' }, { value: 'draft', label: 'Draft' }] }]}
```

`FilterChips({ label, options, value, onChange })` draws the same chips over a board or a chart.
An option can carry a `count`, which shows after its label.

### Filter Types {#filter-types}

The `type` of a filter sets its control and the query keys that it writes:

| `type` | Control | Query |
|---|---|---|
| `text` | A search field | `<key>`, 300 milliseconds after the last key |
| `select` | A menu. With no empty choice in `options`, the grid adds "Any" | `<key>` |
| `chips` | Segmented chips | `<key>` |
| `multi` | A check box per choice, each with an optional `count` | `<key>`, the values with a comma between them |
| `date-range` | Ready ranges and a calendar. `presets` replaces the ready ranges | `<key>From` and `<key>To`, two ISO instants. The end is outside the range |
| `number-range` | Two number fields, with `min`, `max` and a `hint` | `<key>From` and `<key>To`. Both numbers are inside the range |
| `boolean` | Any, Yes and No | `<key>`, `true` or `false` |

```tsx
filters={[
  { key: 'show', label: 'Show', type: 'multi', options: shows },
  { key: 'published', label: 'Published', type: 'date-range' },
  { key: 'plays', label: 'Plays', type: 'number-range', min: 0 },
]}
```

A set filter shows its value in the toolbar and a chip under it. The chip has a remove button, and
"Clear all" takes every filter away. The search text stays. `filterSlot` draws a control of the
page after the filters. The page keeps the value of that control, for example in `refreshKey`.

Each change reads the rows again. For a slow endpoint, set `filterMode="apply"`. The changes then
wait for the "Apply" button, which shows the count of the changed filters. "Reset" drops the
changes. The search box never waits.

### The Column Menu {#the-column-menu}

"Columns" lists the columns with their places. The operator drags a column by its grip. With the
focus on the grip, the arrow keys, Home and End move the column too. The check box hides a column,
and the last visible column cannot be hidden. The number field sets the width in pixels.

"Restore the default columns" drops the saved order, the hidden columns and the widths. The grid
saves the layout per operator in the preference `grid.<id>`.

### Height, Totals and the Open Row {#grid-height-totals}

These props change how the table draws:

| Prop | Effect |
|---|---|
| `fill` | The grid takes the rest of the window height, at least 360 pixels, and the rows scroll under the header. A window under 640 pixels wide keeps the page scroll |
| `density="compact"` | Rows of 32 pixels |
| `totalRow` | `{ label, values, at? }`. The totals stay under the header, or at the foot with `at: 'foot'`. A number shows as the `kind` of its column does |
| `selectedRowId` | Marks the row that is open, for example in a drawer |
| `onRowDoubleClick` | Runs on a double click. Keep a button or a link for the keyboard |
| `hint` of a column | A tooltip on an info icon in the header |

Use `fill` for the grid that ends a page. A grid with cards above it keeps its own height.

### Rows Without an Endpoint {#rows-without-an-endpoint}

A grid can take its rows directly with `rows` instead of an endpoint. It then filters, sorts,
searches and pages on the client. `plain` hides the toolbar and the pager and keeps the sort in the
component, for a short table in a card. Past 1 000 rows the grid logs a warning; read such a list
through an endpoint:

```tsx
<DataGrid id="episode-chapters" label="Chapters" rows={chapters} rowKey={(c) => c.id} plain columns={[{ key: 'title', label: 'Title', grow: true }]} />
```

`rows` is undefined while the data loads. `error` and `onRetry` show a failed read in the grid.

### Loading {#grid-loading}

The first load draws the kit `TableSkeleton` inside the table body, in the real columns, with one
row per row of the page size. The footer with the pager waits for the first answer. A read after a change of the page, the sort, a filter or the search
keeps the old rows at 60 % opacity under a 2 pixel progress bar. The grid holds its height until the answer, so the page does not jump. A grid
with a `source` does the same when its `refreshKey` changes, for example a range outside the grid.

The charts follow the same rule. `ChartFrame` draws a `ChartSkeleton` of the chart's shape at the
chart height, with no visible text, and its screen-reader name stays `<label>: loading`.
`BarList` takes `loading` and draws a `ListSkeleton` of `loadingRows` rows (default `top`). The
[UI kit](../clients-ui/ui-kit.md#loading-placeholders) lists every placeholder, and a repo guard
fails a framework page that draws a loader of its own.

### The Empty Grid {#the-empty-grid}

A grid with no rows shows the kit `EmptyState` in place of the rows. `emptyText` is its sentence,
default "No rows.". `emptyIcon` takes a console icon name and draws the icon above the sentence.
`emptyDescription` is a second line under the sentence: what a row is and how one starts.
`emptyAction` is the next step, such as the create button of the page. A grid with a filter set
shows "Clear filters" in place of the description and the action:

```tsx
<EndpointGrid<Row>
  id="episodes"
  label="Episodes"
  module="app"
  path="/episodes"
  rowKey={(row) => row.id}
  columns={[{ key: 'title', label: 'Title', sortable: true }]}
  emptyText="No episode yet"
  emptyIcon="square-play"
  emptyDescription="An episode is one video of a series."
  emptyAction={
    canWrite ? (
      <ActionButton icon="plus" variant="secondary" onClick={openCreate}>
        Add your first episode
      </ActionButton>
    ) : undefined
  }
/>
```

With a filter set, the empty grid says "No rows match the filters." and shows a "Clear filters"
button in place of `emptyAction`. The grid keeps its toolbar, so the operator can change the
search or the filters. Do not draw a second empty state in the page.

## Page Anatomy {#page-anatomy}

Every framework page follows one layout, and a product page reads the same way when it uses the
same parts:

| Part | Rule |
|---|---|
| Title row | The title on the left with its `count`, the actions on the right, and the primary action with an icon (`PageHeader`). |
| Stat strip | A page with a count worth watching opens with 3 to 6 stat cards, each with a change against the prior period. |
| Filters | Two to four choices: filter chips. More: a select. The search box sits after the filters. |
| Grid | A sort icon on each sortable header, `TimeCell` for times, `StatePill` for states, `PersonCell` for people. |
| Create | A `FormSheet`, with one field or with ten. A page with the form layout only for a flow that needs the full width. |
| Empty | A real empty state has an icon, a sentence and the primary action. |

### The Stat Strip {#the-stat-strip}

`StatStrip` draws a row of stat cards that wraps on a narrow screen. A cell is
`{ key, label, value, hint?, corner?, delta?, loading? }`. `delta` takes
`{ current, prior, inverse?, points? }` and draws the change against the prior figure in the
corner:

```tsx
import { StatStrip } from '@launchwrighthq/console/react';

<StatStrip
  label="Episode figures"
  loading={rows === undefined}
  cells={[
    { key: 'live', label: 'Live', value: 42, delta: { current: 42, prior: 37 } },
    { key: 'draft', label: 'Drafts', value: 6 },
    { key: 'plays', label: 'Plays, 7 days', value: '18,240', delta: { current: 18240, prior: 16100 } },
  ]}
/>;
```

`CounterGroup` is a stat strip over one range with a range select, for figures that the page reads
per range.

## Forms {#forms}

### Create Drawers {#create-dialogs}

Each create flow opens in `FormSheet`, a drawer on the right edge, with one field or with ten. The
page stays in view behind it. Use a page only for a flow that needs the full width, such as a
message composer. `FormDialog` holds a short edit, such as a rename, in a modal dialog:

```tsx
<FormSheet open={open} onClose={close} title="New episode" form={form} submitLabel="Create" onSubmit={(input) => createEpisode(input)}>
  <EpisodeTitleField form={form} />
</FormSheet>
```

Both take `open`, `onClose`, `title`, `description`, `form` (a `useZodForm`), `onSubmit`,
`submitLabel`, `busy` and `error`. `FormSheet` also takes `size`: `sm`, `md`, `lg`, `xl` (576 px,
the default), `2xl` or `3xl` (768 px). A narrower screen gets a drawer of the full width. Cancel
and the submit button of a `FormSheet` stay at the bottom edge while the fields scroll.

Escape, Cancel, the close button and the scrim close the overlay. While the form is dirty, it asks
first (`closeGuard`, default true). The route leave guard stays off, because the overlay holds the
whole form.

### Showing a Refusal {#showing-a-refusal}

Show the refusal of a create inside the drawer, above the fields. Pass `toastErrors: !open` to
`useWrite` and give its `errorText` to the form as `error`:

```tsx
const create = useWrite((input: NewEpisode) => client.post<Episode>('/episodes', input), {
  toastErrors: !open,
  refusals: { 'episodes.title.taken': 'An episode has this title.' },
  onDone: () => {
    form.reset(EMPTY);
    close();
  },
});

<FormSheet open={open} onClose={close} title="New episode" form={form} busy={create.busy} error={create.errorText} submitLabel="Create" onSubmit={(input) => create.run(input)}>
  <EpisodeTitleField form={form} />
</FormSheet>;
```

`errorText` is the sentence of `refusals` for the code, else the general failure text. After a
refusal the drawer stays open and keeps the input. The sentence goes when the next submit starts,
and when the drawer closes. `toastErrors: !open` shows a refusal as a toast when the operator closed
the drawer before the answer came.

### A Flow With Steps {#a-flow-with-steps}

A flow with several steps keeps one `Sheet` open and changes its body. `Stepper` shows the place in
the flow. `SheetForm` is the form of `FormSheet` without the drawer, for a step with fields.
`SheetFooter` is the bottom row of a step that is no form. Put it last in the step:

```tsx
import { SheetForm, SheetStep, useConsole, useWrite, useZodForm } from '@launchwrighthq/console/react';
import { Button, Input, Sheet, SheetFooter, Stepper } from '@launchwrighthq/ui/react';
import { useState } from 'react';
import { z } from 'zod';

const NewShow = z.object({ title: z.string().trim().min(1, 'Give the show a title.') });
const EMPTY = { title: '' };

export function AddShow({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { client } = useConsole();
  const [step, setStep] = useState(0);
  const form = useZodForm(NewShow, EMPTY);
  const create = useWrite((input: z.infer<typeof NewShow>) => client.post<{ id: string }>('/shows', input), {
    toastErrors: !open,
    onDone: () => {
      form.reset(EMPTY);
      setStep(1);
    },
  });
  const close = () => {
    setStep(0);
    onClose();
  };
  return (
    <Sheet open={open} onClose={close} size="3xl" title="Add show">
      <Stepper steps={['Show', 'Feed']} current={step} label="Add show" />
      <SheetStep step={step}>
        {step === 0 ? (
          <SheetForm form={form} busy={create.busy} error={create.errorText} submitLabel="Create" onSubmit={(input) => create.run(input)}>
            <Input label="Title" value={form.values.title} error={form.errors.title} onChange={(e) => form.set('title', e.target.value)} />
          </SheetForm>
        ) : (
          <>
            <p>Send the feed of the show to the podcast directories.</p>
            <SheetFooter>
              <Button onClick={close}>Done</Button>
            </SheetFooter>
          </>
        )}
      </SheetStep>
    </Sheet>
  );
}
```

Wrap the steps in `SheetStep`. When its `step` changes, the focus moves to the first control of the
new step, or to the drawer when the step has none. Without `SheetStep` the focus does not move.
`SheetForm` takes `form`, `onSubmit`, `submitLabel`, `busy`, `error` and `closeGuard`.

### The Form Layout {#the-form-layout}

A long form, such as a message composer, uses the form layout. `FormLayout` holds the sections,
an `aside` column that stays in view while the form scrolls, and a `footer` with the actions that
sticks to the bottom of the window. `FormSection` is a card with a title, an optional `info` tip,
`actions` on the right of its head, and one or two `columns` of fields. `FormField` gives its
control the `id` and the ARIA props, and shows the label, an `info` tip, a `hint` or an `error`,
and a character counter. `wide` makes a field take the whole row of a two-column section:

```tsx
import { ChipPicker, FormField, FormLayout, FormSection, PhonePreview } from '@launchwrighthq/console/react';
import { Button } from '@launchwrighthq/ui/react';

<FormLayout aside={<PhonePreview title={title} body={text} />} footer={<Button variant="primary" onClick={save}>Save</Button>}>
  <FormSection title="Message" columns={2}>
    <FormField label="Title" wide count={{ length: title.length, max: 60 }}>
      {(control) => <input {...control} value={title} onChange={(e) => setTitle(e.currentTarget.value)} />}
    </FormField>
    <ChipPicker label="Channel" options={[{ value: 'push', label: 'Push' }, { value: 'mail', label: 'Mail' }]} value={channel} onChange={setChannel} />
  </FormSection>
</FormLayout>;
```

A counter over its `max` shows as an error. `ChipPicker` takes one choice of a few, and
`ChipMultiPicker` any number of them, in the order of the options. `StickyFooter` is the footer
bar alone.

### Dates {#dates}

`DateField` takes the place of a native date input. The operator types the date, or picks it in the
calendar that the button of the field opens. `mode="datetime"` adds a time. The value is
`YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`, read as UTC, and an empty text is no date:

```tsx
<DateField label="Publish at (UTC)" mode="datetime" value={publishAt} onChange={setPublishAt} />
```

### Date Ranges {#date-ranges}

`RangeSelect` offers the ranges of a chart or a table. Its last entry, "Custom range", opens a panel
with two months and the presets. A custom range is one text, `<fromISO>/<toISO>`, and its end is
outside the range. The days are UTC days, and a reader in another time zone sees "UTC" beside the
select. `useRangeParam` keeps the range in the URL of the page:

```tsx
const [range, setRange] = useRangeParam('7d');
const { from, to, prior } = rangeSpan(range, Date.now());
return <RangeSelect value={range} onChange={setRange} />;
```

`rangeSpan` gives the two instants of any range. The prior period of a custom range has the same
length. Set `custom={false}` when the server route takes the listed ranges only, as the routes of
the `audience` module do.

### JSON Values {#json-values}

A value of a known shape gets one input per field. `TypedFields` takes `fields`, each with `key`,
`label` and a `kind`: `text`, `number`, `boolean`, `choice` (chips) or `date`. It also takes
`value`, `onChange` and `errors` by key. A free value gets `JsonEditor`: a monospace box that shows
the parse error, or the error of its zod `schema`, under it, and a Format button.
`checkJson(text, schema)` is the same check outside the editor:

```tsx
<JsonEditor label="Criteria" value={text} onChange={setText} schema={Criteria} />
```

### The Phone Preview {#the-phone-preview}

`PhonePreview` draws one message in a phone frame as a chat bubble: the `sender`, the `image`, the
`title`, the `body` and the `buttons`. Put it in the `aside` of a form that writes a message, so
each key press updates the preview. With no title and no body it shows `emptyText`.

## Dashboard Widgets {#dashboard-widgets}

The dashboard `/` shows widgets. `ConsoleApp` takes `widgets`, and `defineWidget` checks each one.
A widget can offer its own `ranges` and select `filters`. The frame draws the title, an optional
`hint`, the range picker and the filters, and passes the choices to the component as
`{ range, filters }`:

```tsx
import { defineWidget, useConsole, usePoll, useWidgetData, type WidgetProps } from '@launchwrighthq/console/react';
import { BlockSkeleton } from '@launchwrighthq/ui/react';

const STAT = <BlockSkeleton height={38} />;

function NewEpisodes({ range, filters }: WidgetProps) {
  const { client } = useConsole();
  const query = { range: range ?? '7d', show: filters.show ?? 'all' };
  const poll = usePoll((signal) => client.get<{ count: number }>('/episodes/count', query, signal), 60_000, { key: JSON.stringify(query) });
  const data = useWidgetData(poll);
  if (data === undefined) return STAT;
  return <p className="lw-console-stat">{data.count}</p>;
}

export const newEpisodes = defineWidget({
  id: 'episodes.new',
  title: 'New episodes',
  hint: 'Episodes published in the range.',
  permission: 'episodes.read',
  ranges: ['today', '7d', '30d'],
  defaultRange: '7d',
  filters: [{ key: 'show', label: 'Show', options: [{ value: 'all', label: 'All shows' }, { value: 'daily', label: 'Daily' }] }],
  placeholder: STAT,
  component: NewEpisodes,
});
```

The Edit layout button sits on the page title line through `PageActions`. In edit mode a widget
moves by its grip and sizes by its corner, by pointer or by keyboard: Enter lifts it, the arrow keys
move it, Enter drops it and Escape puts it back. "Add a widget" opens a drawer with every widget the
operator may see. Remove is in the menu of the frame, with an Undo of 10 seconds. A board holds 24
widgets at most. The dashboard keeps the places, the sizes and each choice in the preference
`dashboard.layout`, 500 ms after the last change.

The board has four columns, two under 900 px of its own width and one under 600 px. `span` is the
first width in columns, 1 to 4. `h` is the first height in tiles of 80 px, 2 to 24. Without `h`, or
with `fit`, a widget takes the height of its content. `group` and `icon` place it in the drawer.
`entity` makes a widget of one client or one site: its `Picker` asks for the entity before the
widget goes on the board, and the body gets the id as `entity`.

`WidgetBoard` draws the board on another page. It comes from `@launchwrighthq/console/react/board`,
because it loads the grid library. `readOnly` with `layout` and `owner` draws the board of another
operator, with no edit control and no save.

`defineWidget` throws for a `defaultRange` outside `ranges`, a filter key used twice, and a filter
with no options.

`placeholder` is the kit placeholder of the body's shape. The frame draws it while the saved
choices load, and the body returns the same one before its first answer. A widget with no
`placeholder` gets a 96 pixel `BlockSkeleton`. `useWidgetData(poll)` returns the data, or undefined
before the first answer. It throws when a read failed, and the frame then shows "Could not load"
with a Retry button. When a read runs over an answer on screen, it tells the frame, and the frame
dims the body to 60 % under a 2 pixel progress bar. `widgetData(poll)` throws the same way but
does not tell the frame.

A widget with `ranges` also offers a custom range, and `customRange: false` of `defineWidget` leaves
it out. The range picker of the frame is a `RangeSelect` with `variant="ghost"`: a borderless select with
a calendar icon, and the label for screen readers only. A card head can use the same variant. A
`Card` with a title inside a widget gives its head to the frame, so the widget has one head. Below
480 pixels of frame width the controls move to a second row. The labels of the frame are the
`console.widget.*` keys, and those of the board and its drawer the `console.board.*` keys, so the
`translate` prop of `ConsoleApp` changes them.

## The Sidebar {#the-sidebar}

The sidebar groups the top entries by `nav.group`, under a muted label per group. Under 1024
pixels it is a drawer that the menu button opens.

### Parents and Tab Entries {#parents-and-tab-entries}

A page names its top entry in `nav.parent`. The framework top entries are the ids of
`CONSOLE_TOP_ENTRIES`. The top entry gives the label, the icon, the group and the place in the
sidebar, so the `group` of the page does not count:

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

A top entry with one page is a link to that page. A top entry with two pages or more is a parent:
a button with its icon, its label and a chevron that turns 90 degrees when the parent opens. An
open parent shows its pages under it as indented child links, each with the `nav.label` of its
page, so each page keeps its own path. The page shows no tab row of the top entry, only its own
section tabs. The breadcrumb names the group, the top entry and the page. A page of a module that
is not installed is left out.

The parent of the lit page opens on load and on a navigation to one of its pages. A click on a
closed parent opens it, and goes to its first page when no page of the parent is lit. A click on
an open parent only folds it. A closed parent that holds the lit page is lit itself. The sidebar
keeps the ids of the open parents in the preference `sidebar.open` (`SIDEBAR_OPEN_KEY`). Under
1024 pixels the drawer shows the same child links.

This page adds a Shows page to the Content entry:

```tsx
export const meta = consolePage({
  path: '/shows',
  permission: 'episodes.read',
  nav: { group: 'engage', parent: 'content', label: 'Shows', icon: 'list', order: 40 },
});
```

A `parent` that is no id of the table makes a product top entry with that label. Its group and its
icon come from its first page, and it stands at the place of that page. A page with no `parent` is
a top entry of its own. `nav.tab` and each entry of `navTabs` open the page at `?tab=<tab>`. Read
the value with `useSearchParams()`:

```tsx
export const meta = consolePage({
  path: '/shows',
  permission: 'episodes.read',
  nav: { group: 'engage', label: 'Shows', icon: 'list', parent: 'Catalogue' },
  navTabs: [{ group: 'engage', label: 'Archived shows', icon: 'list', parent: 'Catalogue', tab: 'archived' }],
});
```

### Groups and Count Badges {#groups-and-count-badges}

A click on the heading of a group closes or opens the group. A closed group keeps its lit entry on
show. The sidebar keeps the ids of the closed groups in the preference `sidebar.closed`
(`SIDEBAR_CLOSED_KEY`). In rail mode every group stays open.

`navCount` of a page reads the count of the pill on its sidebar entry. Each child link shows the
count of its page, and a closed parent shows the sum of the counts of its pages. The counts are
read again every 60 seconds (`NAV_COUNT_MS`). A count of 0 or null shows no pill, and a count
above 99 shows `99+`. The approvals page counts the requests that wait:

```tsx
export const meta = consolePage({
  path: '/approvals',
  permission: 'approvals.read',
  nav: { group: 'platform', parent: 'operations', label: 'console.nav.approvals', icon: 'circle-check', order: 20 },
  navCount: async (client, signal) => (await client.get<{ pending: number }>('/approvals/count', undefined, signal)).pending,
});
```

`consolePage` throws `console.page.nav_count` for a `navCount` that is no function.

### Rail Mode {#rail-mode}

From 1025 pixels of width, a button with a panel icon in the brand row narrows the sidebar to 64
pixels. In rail mode the brand mark stays at the top, and the button sits under it. Each entry
shows its icon and its label in a tooltip, and a group heading is a rule. A parent icon opens a
menu of its pages to the right of the rail, and the arrow keys, Enter and Escape work in the menu.
A count shows as a dot on the icon, with no number. No label, chevron or pill shows in the rail.
The sidebar keeps the choice in the preference `sidebar.rail`.

In both modes the entries scroll between the brand row and the footer, so the footer always
shows. On load the sidebar scrolls the lit entry into view. In rail mode the tooltip and the
parent menu are fixed to the window, so the scroll box of the entries does not cut them.

### The Footer {#the-sidebar-footer}

The footer shows a 32 pixel avatar with the initials of the operator, the name (else the email,
else the user id), the role and the sign-out button. In rail mode the avatar and the button stack.
`GET /v1/console/me` gives the `operator` block `{ name, email, role }`. A console extension with
an `operator(ctx, actor)` hook gives the name and the email; `authConsole` of `auth` has one.

### The Active Item {#the-active-item}

`activeNavItem(location, table)` picks the lit sidebar entry, and the breadcrumb uses the same
pick. The first match wins: the entry of the current page, then the entry of the page's
`section`, then the entry with the longest path that is a prefix of the current path. Among the
entries of one page, the `tab` query value picks the entry. So every tab of a section lights its
entry, and `/episodes/e1` lights Episodes. A top entry is lit when one of its pages is
active. The breadcrumb reads the group, the top entry, the entry and the page title, and a label
equal to the one before it shows once, such as "Engage › Content › Shows".

The Audience page of the [`audience` module](../payments-growth/audience.md) adds product cards
through the `audienceCards` prop of `ConsoleApp`. `BarList` draws its ranked rows with an
"Others" row that opens the rest in place, and a product page can use it too.

### The World Map {#world-map}

The kit world map sits in its own subpath, `@launchwrighthq/console/world-map`, so the atlas of
about 100 KB loads only in the chunk of a card that shows it. The Geo card of the Audience page and
the realtime map of the partner console both use it. Load it with `lazy`, and give the placeholder
the size of the map:

```tsx
import { WORLD_MAP_HEIGHT, WORLD_MAP_WIDTH } from '@launchwrighthq/console/react';
import { MapSkeleton } from '@launchwrighthq/ui/react';
import { lazy, Suspense } from 'react';

const WorldMap = lazy(() => import('@launchwrighthq/console/world-map'));

<Suspense fallback={<MapSkeleton width={WORLD_MAP_WIDTH} height={WORLD_MAP_HEIGHT} />}>
  <WorldMap values={new Map([['US', 12], ['DE', 4]])} label="Users by country" metric="Users" formatValue={String} />
</Suspense>;
```

`values` maps an ISO 3166 alpha-2 code to a figure. A country gets the shade of the square root of
its figure, and a country too small for the atlas, such as Singapore, gets a dot. A hover shows
the country (`countryName`, default its English name), the figure and its share. `loading` draws
the land as the kit map placeholder.

`mode="bubbles"` draws plain land and one bubble per country, at the centre of its largest
landmass. The radius grows with the square root of the figure. The map names each country whose
landmass is wider than its name, and hides the names under 560 pixels of map width. `zoom` adds
zoom in, zoom out and reset buttons at the top right. A drag pans the map while it is zoomed in.
The default mode, `shade`, stays the mode of the Geo card and the dashboard widget.

```tsx
<WorldMap mode="bubbles" zoom values={online} label="Users online now by country" metric="Online now" formatValue={String} />
```

### The Realtime Page {#the-realtime-page}

The Realtime page (`/online`) reads `GET /v1/console/online` every 10 seconds. The answer holds
the users online now (`count`, `rows`) and the figures of the last 30 minutes from the presence
rosters of the `analytics` module:

| Field | Value |
|---|---|
| `last30` | Distinct users with a beat in the last 30 minutes, or online now. |
| `last5` | The same count for the last 5 minutes. |
| `minutes` | 30 entries `{ at, users }`, oldest first. The last entry is the minute in progress. |

A user online now also counts in the minute in progress, because a beat with a long TTL keeps a
user online past the minute of the beat. The rosters live in the shared cache, so every replica
gives the same answer.

The page shows the Realtime users card first: the bubble map with zoom, and a card over its bottom
left corner with the two figures and a bar per minute from -30 min to -1 min. Under 640 pixels of
card width the figures card moves under the map. The Users by page and Users by country cards
follow side by side, in one column under 600 pixels, and then the grid of the users online now.
While the first read is out, the map, the figures and the bars show placeholders. A failed first
read shows the alert of the page kit with a Try again button.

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
import { ConsoleApp, genericPages } from '@launchwrighthq/console/react';
import { createRoot } from 'react-dom/client';
import * as episodes from './pages/episodes.page.tsx';

const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root element');
const pages = [...(await genericPages()), { page: episodes }];
createRoot(root).render(<ConsoleApp pages={pages} brand="Podcasts" />);
```

The console components bring their own CSS, so the entry loads the theme CSS alone. The rules sit in
the cascade layer `components.lw-console`, and a rule of the project in no layer wins over them.

The shell has a dark sidebar with the `brand`
and the operator footer, and a header with the breadcrumb, the header items, the environment badge,
a refresh button and a system, light or dark theme switch. Under 1024 pixels the sidebar is a
drawer that the menu button opens.

A text `brand` gets a round mark with its first letter. To show a logo, pass the name and the URL
of a square image. The logo is the mark in the sidebar, in rail mode and on the sign-in and status
screens.

```tsx
const brand = { name: 'Podcasts', logo: '/logo-mark.svg' };
createRoot(root).render(<ConsoleApp pages={pages} brand={brand} />);
```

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

Each page loads by route. The first load holds the `meta` of every page, which the sidebar and the
search read, and the component arrives when its route opens. Keep side effects out of `meta`: the
plugin runs it apart from the component.

The build leaves out the generic and module pages of each module that `launchwright.config.ts` does
not enable. `pageDiscovery({ modules: ['auth', 'rbac'] })` names the modules by hand, and
`modules: false` keeps every page.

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

The header also shows the counters of the page and the time of the last good answer of any read
("Last update: 21:19:00", `LastUpdate`). A page puts a live figure in the header with `HeaderSlot`
and `HeaderCounter({ icon, value, label })`:

```tsx
<HeaderSlot>
  <HeaderCounter icon="radar" value={online} label="Online now" />
</HeaderSlot>
```

An item with a leaf shows only to an operator who holds it. Each item has its own error boundary: an
item that throws disappears, the rest of the header stays, and the browser log gets
`console.header.failed` with the id. Two items with one id throw `console.header.duplicate` when the
app starts. Under 1024 pixels the items move to a second row under the bar.

The environment shows as a coloured pill, with the version and the release in its tooltip. The
sign-out button sits in the [sidebar footer](#the-sidebar-footer); the header has none. It
posts `/auth/sign-out` and then opens the sign-in route. With `signIn={false}` it shows the
signed-out screen and calls `onUnauthorized`. When the sign-out fails, the page stays and an error
toast says why. A project with its own sign-out page sets `signOut={false}` to remove the button.
`signOut={{ client }}` gives the button another sign-in client, for example one with another
`baseUrl`. The field `to` of `signOut`, such as `'/episodes'`, opens that console path after the
sign-out, in place of the sign-in route. The session stays mounted. The [demo build](#the-demo-build) uses it.

## The Audit Page {#the-audit-page}

The audit page `/audit` comes with `auditConsole` of `@launchwrighthq/console/audit`. It pages by
number, 50 rows a page by default. The Time, Actor and Action columns sort on a click of the header,
and the newest row comes first by default. The Time filter sends the keys `from` and `to`. The Actor, Action and Entity filters are menus with the
values of `GET /v1/console/audit/filters`, read once per page view. Their first choice, "Any",
clears the filter. Entity id stays a text filter.

Mount `auditConsole` with the console extensions of the server, as the playground does. It
registers the leaf `audit.read`. Without the mount, the sidebar has no Audit log entry and the
dashboard has no "Recent changes" widget (`audit.recent`), because both need that leaf.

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

The page opens with a stat strip from `GET /v1/console/queue/figures`. Queued, Running and Waiting
count the jobs in that state now, so they have no prior period. Failed, Dead and Done count the
jobs that entered the state in the last 24 hours, by `updated_at`, and show the change against
the 24 hours before. A rise of Failed or Dead shows as bad news.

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

## Console Kinds {#console-kinds}

A console kind is a second console for another audience, such as the hosts of the `podcasts`
shows. It uses every part of the operator console: the shell, the kit, the data grid and the
widgets. The module that owns the audience registers the kind in `CONSOLE_KINDS` of `console`, and
the sign-in side of the kind in `auth` (see [Console Kinds and Console
Links](../security/authentication.md#console-kinds)). The
[partners](../payments-growth/partners.md) module registers the kind `partner` this way.

```ts
import { CONSOLE_KINDS } from '@launchwrighthq/console';

app.get(CONSOLE_KINDS).register({
  kind: 'host',
  prefix: '/host-console',
  operatorPrefix: '/console/shows',
  auth: 'session',
  audience: 'host',
  host: 'hosts.podcasts.example',
  paths: ['/auth/console/host/'],
  leaves: () => HOST_LEAVES,
  session: (ctx) => hostScope(ctx),
  org: (ctx, slug) => showBySlug(ctx, slug),
});
```

`register` throws `console.kind.host` when the host equals config `console.host` or the host of
another kind.

### Twin Routes {#twin-routes}

A twin route is one handler at two paths. A host reads its episodes at
`/v1/host-console/episodes`, and an operator reads the same answer at
`/v1/console/shows/:slug/episodes`:

```ts
import { twinEndpoints, twinRoutes } from '@launchwrighthq/console';

const twin = twinEndpoints<Show>();
const listEpisodes = twin({ id: 'episodes.list', summary: 'List the episodes', output, handle: ({ ctx, scope }) => episodesOf(ctx, scope.org) });

const table = twinRoutes(app, { kind: 'host', module: 'shows' }, (t) => {
  t.mountTwin('/episodes', listEpisodes, { leaf: 'episodes.read', operator: 'shows.read' });
});
```

- The member route needs a live session of the kind (else a bare 401) and the leaf (else 403).
- The operator route needs the RBAC leaf `operator`. Its scope holds every leaf of the kind, with
  `operatorView: true`. An unknown slug answers 404.
- A route with `feature` answers 404 on the member side while the switch of the organisation is
  off.
- With a `cache` on the kind, a read stays 60 seconds per scope and query. A write stamps the
  organisation, so the next read misses.

### The Host Rule {#the-host-rule}

With the `host` of a kind set, the routes under the kind prefix answer only on that host. That
host answers no other handler route, except the `paths` of the kind. `/mcp` and the OAuth metadata
answer on each console host. Every refusal answers 404.

### The Bundle of a Kind {#the-bundle-of-a-kind}

A page declares its kinds: `consolePage({ ..., kinds: ['host'] })`. A page with no `kinds` is an
operator page. One allow list of page folders per kind, `console-kinds.json` beside the Vite config
of the console app, feeds the build and the lint:

```json
{ "host": ["./src/host/"] }
```

Build the bundle of the kind into `dist-host`:

```bash
lw console build --kind host
```

The build defines `__LW_CONSOLE_KIND__`, so `pageDiscovery()` takes only the pages of the kind
folders. The build fails when a chunk holds a page outside those folders, and names each file. The
ESLint rule `console-kinds/imports` of `consoleKindsPlugin` reports a kind page that imports an
operator page. Give each kind its own entry file and load it by the flag, so the bundle of one kind
holds no page of the other:

```tsx
// apps/console/src/main.tsx
declare const __LW_CONSOLE_KIND__: string | undefined;

const kind = typeof __LW_CONSOLE_KIND__ === 'string' ? __LW_CONSOLE_KIND__ : 'operator';
void (kind === 'host'
  ? import('./host.tsx').then((m) => m.renderHostConsole(root))
  : import('./operator.tsx').then((m) => m.renderOperatorConsole(root)));
```

> [!WARNING]
> Do not use a top-level `await` in this entry. The build puts the entry in the core chunk, and the
> kind chunk imports the core chunk. An `await` of the kind chunk then waits on itself, and the
> page stays blank.

### The Enter Route and the Banner {#the-enter-route}

A kind console signs in only by a one-time link, `https://<host>/enter#t=<token>`:

```tsx
const auth = createConsoleSignInClient({ baseUrl: '/auth/console/host' });
<ConsoleApp kind="host" groups={['overview', 'setup']} pages={pages} signIn={false} enter={{ client: auth }} signOut={{ client: auth }} />;
```

The enter route reads the token from the fragment, clears it from the address bar and posts it
once. Every refusal draws one screen, "Link is expired". A good token opens the page to come back
to. That page is `next` of the enter address, else the page that the signed-out screen remembered
in `localStorage` in the last 15 minutes. So a person who opens a deep link signed out, such as an
OAuth consent, opens a new sign-in link and comes back to that page. Only a path of the console
counts: `//host`, `https://host` and `/enter` open `/`. A user with no page at `/` lands on the
first sidebar entry that the user holds. In a Log in as session, the banner names the organisation
and the operator, and its End button signs out and closes the window.

## The Demo Build {#the-demo-build}

`lw example build` builds the console as a static site on recorded API answers.
[Example Apps](../clients-ui/examples.md) explains the record and the build. The adapter of kind
`console` comes from `@launchwrighthq/console/example`. It adds the `consoleDemo({ base, fixtures })`
plugin of `@launchwrighthq/console/vite` to the build. A normal bundle holds no demo code.

In a demo build, `ConsoleApp` renders your props with these changes:

- The client answers from the fixtures through `demoFetch` of `@launchwrighthq/http/demo`. A write
  gets its recorded answer and changes the lists in memory, and a reload restores the fixtures. A
  write with no recording answers 501, and the page shows the error.
- The history serves the console under the base path of the build.
- No sign-in route, no enter route and no stale bundle reload. The recorded `me` signs in the
  operator, and the sign-out opens the first page.
- A banner over the shell says "Example with sample data. Changes stay until you reload." and links
  to the docs. The labels are `console.demo.banner` and `console.demo.docs`.
- The top entry UI elements (`ui-elements`) has one page per story group of
  `@launchwrighthq/ui/react/stories` and `@launchwrighthq/console/react/stories`, at
  `/ui-elements/<group>`, each with an icon of its own. Each page shows each story at its defaults
  and at each preset.

The base path works outside a demo build too. `createBrowserHistory(window, { base })` serves the
console under a path such as `/podcasts/admin/`:

```tsx
<ConsoleApp pages={pages} history={createBrowserHistory(window, { base: '/podcasts/admin/' })} />;
```

Locations and `navigate` paths stay console paths, such as `/episodes`. The address bar holds the
base, and `Link` writes the base into its `href`. A path outside the base stays as it is, so the
console shows its not-found page.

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
