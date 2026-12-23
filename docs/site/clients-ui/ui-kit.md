---
title: UI Kit
sources:
  - modules/ui/README.md
  - modules/ui/module.toml
  - modules/ui/ts/src/config.mts
  - modules/ui/ts/src/provider.mts
  - modules/ui/ts/src/index.mts
  - modules/ui/ts/src/solid/index.mts
  - modules/ui/ts/src/react/index.mts
  - modules/ui/ts/src/services/classes.mts
  - modules/ui/ts/src/services/toasts.mts
  - modules/ui/ts/src/services/overlay-stack.mts
  - modules/ui/ts/src/services/scroll-lock.mts
  - modules/ui/ts/src/services/qr.mts
  - modules/ui/ts/src/services/stale-reload.mts
  - modules/ui/ts/src/services/kit-rules.mts
  - modules/ui/ts/src/services/kit-css.mts
  - modules/ui/ts/src/services/placement.mts
  - modules/ui/ts/src/services/tab-scroll.mts
  - modules/ui/ts/src/solid/services/context.tsx
  - modules/ui/ts/src/solid/services/button.tsx
  - modules/ui/ts/src/solid/services/text-input.tsx
  - modules/ui/ts/src/solid/services/select.tsx
  - modules/ui/ts/src/solid/services/check-inputs.tsx
  - modules/ui/ts/src/solid/services/field.tsx
  - modules/ui/ts/src/solid/services/searchable-select.tsx
  - modules/ui/ts/src/solid/services/multi-select.tsx
  - modules/ui/ts/src/solid/services/toggle-group.tsx
  - modules/ui/ts/src/solid/services/radio-group.tsx
  - modules/ui/ts/src/solid/services/code-input.tsx
  - modules/ui/ts/src/solid/services/copy-button.tsx
  - modules/ui/ts/src/solid/services/dialog.tsx
  - modules/ui/ts/src/solid/services/sheet.tsx
  - modules/ui/ts/src/solid/services/popover.tsx
  - modules/ui/ts/src/solid/services/tooltip.tsx
  - modules/ui/ts/src/solid/services/toaster.tsx
  - modules/ui/ts/src/solid/services/overlay-layer.tsx
  - modules/ui/ts/src/solid/services/confirm.tsx
  - modules/ui/ts/src/solid/services/reason.tsx
  - modules/ui/ts/src/solid/services/page-header.tsx
  - modules/ui/ts/src/solid/services/empty-state.tsx
  - modules/ui/ts/src/solid/services/timeline.tsx
  - modules/ui/ts/src/solid/services/stat-card.tsx
  - modules/ui/ts/src/solid/services/status-badge.tsx
  - modules/ui/ts/src/solid/services/alert.tsx
  - modules/ui/ts/src/solid/services/relative-time.tsx
  - modules/ui/ts/src/solid/services/code-panel.tsx
  - modules/ui/ts/src/solid/services/spinner.tsx
  - modules/ui/ts/src/solid/services/badge.tsx
  - modules/ui/ts/src/solid/services/avatar.tsx
  - modules/ui/ts/src/solid/services/card.tsx
  - modules/ui/ts/src/solid/services/skeleton.tsx
  - modules/ui/ts/src/solid/services/section-head.tsx
  - modules/ui/ts/src/react/services/section-head.tsx
  - modules/ui/ts/src/solid/services/tabs.tsx
  - modules/ui/ts/src/solid/services/menu.tsx
  - modules/ui/ts/src/solid/services/wayfinding.tsx
  - modules/ui/ts/src/solid/services/qr.tsx
  - modules/ui/ts/src/stories/index.mts
  - modules/ui/ts/src/html/index.mts
  - modules/ui/ts/src/html/services/bind.mts
  - modules/ui/ts/src/html/services/dialog.mts
  - modules/ui/ts/src/html/services/confirm.mts
  - modules/ui/ts/src/html/services/menu.mts
  - modules/ui/ts/src/html/services/range-input.mts
  - modules/ui/ts/src/html/services/toaster.mts
synced:
  commit: 4dd507ed7
  hash: sha256:660e4543b6fecc8bbd273073e9aaa9df5de6bbe9d148b6d99818c13943de8ba5
---

# UI Kit

- [Introduction](#introduction)
- [Setting Up the Kit](#setting-up-the-kit)
  - [Choosing a Kit](#choosing-a-kit)
  - [Loading the Styles](#loading-the-styles)
- [Controls](#controls)
  - [Buttons and Inputs](#buttons-and-inputs)
  - [Icons](#icons)
  - [Choice Controls](#choice-controls)
- [Dialogs and Overlays](#dialogs-and-overlays)
  - [Confirming an Action](#confirming-an-action)
  - [Asking for a Reason](#asking-for-a-reason)
  - [Sheets and Popovers](#sheets-and-popovers)
  - [Overlay Rules](#overlay-rules)
- [Toasts](#toasts)
  - [The Toast Store](#the-toast-store)
  - [Toast Presets](#toast-presets)
- [Content Components](#content-components)
  - [Server Facts](#server-facts)
  - [Status Tones](#status-tones)
  - [QR Codes](#qr-codes)
  - [Loading Placeholders](#loading-placeholders)
- [Navigation Components](#navigation-components)
- [Styling the Components](#styling-the-components)
- [Plain HTML Pages](#plain-html-pages)
  - [Dialogs and Confirmation](#html-dialogs)
  - [Menus, Tabs and Small Overlays](#html-controls)
  - [Date Ranges and Toasts](#html-date-range)
- [Moving From a Hand-Made Admin Kit](#moving-from-a-hand-made-admin-kit)
  - [Overlays and Feedback](#moving-overlays)
  - [Forms and Inputs](#moving-forms)
  - [Content and Display](#moving-content)
  - [Charts and Figures](#moving-charts)
  - [Grids and Dashboards](#moving-grids)
- [Browsing the Kit](#browsing-the-kit)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `ui` module gives two component kits, one for Solid and one for React. Both read the same
`--lw-*` CSS variables that the theme of the project writes, so one theme styles both. The
components have the same names and props in both kits. Solid takes `class` and React takes
`className`. Each component has the keyboard, focus and ARIA rules of its kind built in. This page
builds one screen of the `podcasts` admin: an episode page with a delete button, a confirm dialog
and a toast. [Themes](themes.md) explains where the colours come from.

## Setting Up the Kit {#setting-up-the-kit}

A project needs three things: the theme name in the config, the theme provider and the theme CSS
in each app. `lw new` writes the first two for the `default` theme. The `ui` section holds the
name of the active theme:

```ts
// launchwright.config.ts
modules: {
  // ...
  ui: { theme: 'default' },
},
```

The boot fails with a `BootError` that names the key `ui.theme` when the key is missing. When no
theme provider registers the name, the error code is `ui.theme.unknown`.

### Choosing a Kit {#choosing-a-kit}

Import the components from `@launchwrighthq/ui/solid` or `@launchwrighthq/ui/react`. Compile the
Solid kit with `vite-plugin-solid`, which the `webPreset` of [Builds](builds.md) adds. The React
kit needs React 19. The two kits also export `createToastStore`, so a browser bundle takes the
toast store from the kit and does not import the kernel.

The two kits behave the same. The state and the keyboard rules of the searchable select, the
menu, the tabs, the popover, the tooltip and the copy button are written once, as state machines
that import no UI library. Each kit renders the state of the machine and keeps only its markup.
An overlay of either kit uses one Escape and Tab rule.

`@launchwrighthq/ui` and `@launchwrighthq/ui/react` also export `createStaleReload`. It is the
cache-busting reload after a deploy that the client and the console share.
[Stale Bundles](client-apps.md#stale-bundles) explains it.

### Loading the Styles {#loading-the-styles}

Each component imports its own rules, so the bundle of an app holds the CSS of the components that
it uses. The rules read the `--lw-*` variables. Import the theme CSS, which holds the variables,
once in each app. With Tailwind 4, also import the map of colours:

```tsx
// apps/client/src/main.tsx
import '@launchwrighthq/theme-default/theme.css';
import '@launchwrighthq/theme-default/tailwind.css';
```

The kit rules sit in the cascade layer `components.lw-kit`. A rule of the app that is in no layer
wins over them, and so does a Tailwind utility class. The base styles of Tailwind stay under the
kit. Each CSS file of the kit and of the theme states this order, so the import order does not
matter. Put a reset such as `* { margin: 0 }` into `@layer base`, or it also resets the components.

A page that uses the `lw-` classes with no component import, such as a server page or plain HTML,
also loads `@launchwrighthq/theme-default/kit.css`. It holds every kit rule.
[Plain HTML Pages](#plain-html-pages) gives such a page the behavior of the kit.

## Controls {#controls}

### Buttons and Inputs {#buttons-and-inputs}

`Button` takes `variant` (`primary`, `secondary`, `ghost` or `danger`), `size` (`sm`, `md` or `lg`),
`loading` and `icon`, a leading icon such as the plus of a create action. A `primary` button fills with the primary role. A `secondary` button is a surface
with a grey outline, and a `ghost` button has no fill until hover. Buttons and fields use the `sm`
radius, 12 pixels in the default theme, and a card uses `md`, 20 pixels, with the soft card
shadow. A loading button is `aria-busy` and blocks clicks. On hover, a solid fill moves toward
the ink colour (`--lw-color-on-surface`) by twice `--lw-state-hover`, and a press moves it by twice
`--lw-state-pressed` and 1 pixel down. A `secondary` fill moves one surface step per state, and
a `ghost` fill takes the state share of the ink. A disabled or loading button keeps its look.
Under `prefers-reduced-motion`, the colours change without a transition or a move. `Input`, `Textarea` and `Select`
take a `label`, and `Input` and `Textarea` also take a `hint` and an `error`. `Select` also takes
an `error`. An `error` sets `aria-invalid` and is announced. `Checkbox` and `Toggle` are the other basic controls. `Field`
puts a label, a hint and an error around any control that is not an `Input`:

::: code-group

```tsx [Solid]
import { Button, Input } from '@launchwrighthq/ui/solid';

export function RenameEpisode(props: { error?: string; save: () => void }) {
  return (
    <form onSubmit={(event) => { event.preventDefault(); props.save(); }}>
      <Input label="Title" hint="Shown in the feed." error={props.error} />
      <Button type="submit" variant="primary">Save</Button>
    </form>
  );
}
```

```tsx [React]
import { Button, Input } from '@launchwrighthq/ui/react';

export function RenameEpisode(props: { error?: string; save: () => void }) {
  return (
    <form onSubmit={(event) => { event.preventDefault(); props.save(); }}>
      <Input label="Title" hint="Shown in the feed." error={props.error} />
      <Button type="submit" variant="primary">Save</Button>
    </form>
  );
}
```

:::

### Icons {#icons}

Both kits draw their glyphs with lucide: `lucide-solid` in the Solid kit and `lucide-react` in the
React kit. Each file imports one icon, so a bundle holds only the icons it uses. Import the icons
of your app the same way, one path per icon, and list the lucide package in the dependencies of
the app:

::: code-group

```tsx [Solid]
import Plus from 'lucide-solid/icons/plus';
import { Button } from '@launchwrighthq/ui/solid';

<Button variant="primary" icon={<Plus size={16} aria-hidden="true" />}>New episode</Button>;
```

```tsx [React]
import Plus from 'lucide-react/icons/plus';
import { Button } from '@launchwrighthq/ui/react';

<Button variant="primary" icon={<Plus size={16} aria-hidden="true" />}>New episode</Button>;
```

:::

The kit parts that draw a lucide icon:

| Component | Icon |
|---|---|
| `Select` | A chevron in the part `chevron`, inside the part `control`, for a single select. |
| `Alert` | The icon of its tone in the part `icon`: info, a check, a triangle or a circle. |
| `Breadcrumb` | A chevron in the part `separator` between two items. |
| `Pager` | A chevron on Previous and on Next. |
| `Stepper` | A check on each done step. |
| `CopyButton` | A copy icon, then a check after the copy. |
| `Sheet`, `Toaster`, `InfoTooltip` | The close mark and the info mark. |

### Choice Controls {#choice-controls}

| Component | What it is |
|---|---|
| `SearchableSelect` | A combobox that filters by every word, without case and accents. |
| `MultiSelect` | Check boxes in a popover. |
| `ToggleGroup` | Buttons with `aria-pressed`. |
| `RadioGroup` | Native radios in a `fieldset`. |
| `CodeInput` | One field for a one-time code. |

The filter rule of `SearchableSelect` is also a function, `filterOptions`, so a list outside the
kit can match in the same way.

## Dialogs and Overlays {#dialogs-and-overlays}

`Dialog` is the base. It takes `open`, `onClose`, `title` and an optional `description`, and it has
`role="dialog"` with `aria-modal`. The parent owns `open`. `onClose` runs on Escape and on a click
on the backdrop, and the parent sets `open` to false.

### Confirming an Action {#confirming-an-action}

`ConfirmDialog` is a `Dialog` with `role="alertdialog"`. It has Cancel and a confirm button. The
focus starts on Cancel. With `danger`, the confirm button is red. The confirm button shows busy
until the promise of `onConfirm` settles, and the parent closes the dialog. With `phrase`, the
dialog shows a text field, and the confirm button stays off until the typed text equals the phrase.
The default label of the field is `Type <phrase> to confirm`. The words Cancel and the field label
come from the `text` of `KitProvider`, so an app in another language sets them once (see
[Styling the Components](#styling-the-components)). This is the episode screen of `podcasts`. It deletes an episode and raises the `saved` toast:

```tsx
// apps/console/src/pages/episode.page.tsx
import { createSignal } from 'solid-js';
import { Button, ConfirmDialog, PageHeader, Toaster, createToastStore, toastPresets } from '@launchwrighthq/ui/solid';

const toasts = createToastStore();
const presets = toastPresets(toasts);

export function EpisodeScreen(props: { title: string; remove: () => Promise<void> }) {
  const [asking, setAsking] = createSignal(false);
  return (
    <>
      <PageHeader
        title={props.title}
        actions={<Button variant="danger" onClick={() => setAsking(true)}>Delete</Button>}
      />
      <ConfirmDialog
        open={asking()}
        onClose={() => setAsking(false)}
        title="Delete this episode?"
        description="Listeners lose the episode."
        confirmLabel="Delete"
        danger
        onConfirm={async () => {
          await props.remove();
          setAsking(false);
          presets.saved('Episode deleted.');
        }}
      />
      <Toaster store={toasts} label="Notices" />
    </>
  );
}
```

`AlertDialog` has one button. It calls `onClose`, and `okLabel` names it. The default label is
`ok` of the kit text, `OK` in English.

### Asking for a Reason {#asking-for-a-reason}

`ReasonDialog` asks for the reason of an audited write, for example a refund or a ban. The confirm
button stays off until the reason has `minLength` characters (default 1). `onConfirm` gets the
trimmed text. The dialog handles no error itself: your function does:

```tsx
import { ReasonDialog } from '@launchwrighthq/ui/solid';

<ReasonDialog
  open={asking()}
  onClose={() => setAsking(false)}
  title="Unpublish this episode?"
  reasonLabel="Reason"
  confirmLabel="Unpublish"
  minLength={10}
  onConfirm={(reason) => unpublish(reason)}
/>;
```

### Sheets and Popovers {#sheets-and-popovers}

`Sheet` is a modal panel on one edge. `side` is `right` (default), `left` or `bottom`, and
`closeLabel` names the close button. `Popover` is not modal: a pointer press outside or Escape
closes it, and Escape gives the focus back to the trigger. The open panel shows in the top layer
at the trigger, so a scroll box or a `Sheet` does not clip it. It moves above the trigger near the
bottom edge, and to the right edge of the trigger near the right edge. `Tooltip`, `InfoTooltip`
and `OverflowText` are the small overlays.

`size` sets the width of a left or right `Sheet`. The default is `md`, and a narrower
screen gets the full width:

| `size` | `sm` | `md` | `lg` | `xl` | `2xl` | `3xl` |
|---|---|---|---|---|---|---|
| Width | 384 px | 448 px | 512 px | 576 px | 672 px | 768 px |

`SheetFooter` is the bottom row of a `Sheet`: its buttons stay in view while the body scrolls. Put
it last in the sheet, or last in a form in the sheet. A leading `p` or `span` sits at the left end:

```tsx
<Sheet open={open()} onClose={close} size="xl" title="Edit episode">
  <EpisodeFields />
  <SheetFooter>
    <Button variant="secondary" onClick={close}>Cancel</Button>
    <Button onClick={save}>Save</Button>
  </SheetFooter>
</Sheet>
```

The parent of `SheetFooter` becomes one column. Give fields in a grid an element of their own.

### Overlay Rules {#overlay-rules}

`Dialog`, `Sheet` and `Popover` record themselves in one overlay stack while they are open:

| Rule | Behavior |
|---|---|
| Escape | Closes the newest overlay only (`isTopOverlay`). A dialog over a sheet closes first. |
| `exclusive` | A `Sheet` with `exclusive` closes every other open overlay before it opens (`dismissOtherOverlays`). |
| Focus | A modal overlay moves the focus in, keeps Tab inside and gives the focus back on close, unless the focus is already in another open modal panel. |
| Scroll lock | `Dialog` and `Sheet` call `lockScroll()`. The lock is reference counted and sets `overflow-y: hidden` on the element with `data-lw-scroll-root`, else on the root element. The last release puts the old inline value back. |

Other code reads the stack with `hasOpenOverlay()`, `openOverlayCount()` and
`subscribeOverlays(listener)`. In React, `useHasOpenOverlay()` gives the same fact, and in Solid
`createHasOpenOverlay()`. The modal arbiter of the `modals` module reads the stack for its gate,
see [Modals](../digging-deeper/modals.md). The root export `@launchwrighthq/ui` has the stack too,
with no DOM code.

A part inside a `Dialog` or a `Sheet` can ask before the overlay closes, such as a form with
unsaved changes. `useCloseGuard(guard)` adds a guard, `() => boolean | Promise<boolean>`, to the
nearest `Dialog` or `Sheet`. Escape, the close button and the scrim run the guards, and call
`onClose` only when each one answers true. `useOverlayClose()` gives the same guarded close for a
Cancel button. A parent that sets `open` to false itself runs no guard.

## Toasts {#toasts}

### The Toast Store {#the-toast-store}

`createToastStore()` holds the toasts that `Toaster` shows. A toast has a `tone` (`neutral`,
`info`, `success`, `warning` or `error`). An `error` or `warning` toast is announced as an alert.
Three more fields give control:

- `key`: a new toast with the same key replaces the old one, so one condition shows once.
- `persistent`: the toast is a condition. It has no timer, and the trim to `max` (default 3) skips
  it. `clear(key)` removes it.
- `timeoutMs`: the milliseconds before the toast goes. The default is 5000, and 10 000
  (`ERROR_TOAST_MS`) for an `error`. 0 keeps the toast until dismissed.

`createToastStore({ errorTimeoutMs })` sets the time of an `error` toast with no `timeoutMs`.
`errorTimeoutMs: 0` keeps each one until dismissed.

`Toaster` takes the `store`, a `label` for assistive technology, a `dismissLabel` and a
`placement`: `bottom-end` (default), `bottom`, `top` or `top-end`. While an overlay is open (a
`Dialog`, a `Sheet` or a `Popover`), the region gets the class `lw-toast__region--clear` and sits
at the top center of the viewport, so no toast covers the actions of a dialog. When the last
overlay closes, the region returns to its `placement`.

### Toast Presets {#toast-presets}

`toastPresets(store, words?)` raises the toasts that every app raises the same way. `words`
replaces the English sentences of `TOAST_WORDS`, for example with a translation:

| Preset | Toast |
|---|---|
| `saved(message?)` | `success`, 5 s |
| `failed(reason?)` | `error`, 10 s (`errorTimeoutMs` of the store) |
| `rateLimited(retryAfterSeconds?)` | `error`, key `lw.rate-limited`, gone when the wait ends, or after the time of an `error` toast with no wait |
| `offline()`, `online()` | persistent `error`, key `lw.offline` |
| `network()`, `reachable()` | persistent `error`, key `lw.network` |
| `error(err)` | `network` for status 0 or no status, `rateLimited` for 429 (reads `retryAfter`), else `failed` with the message |

[Client Apps](client-apps.md#error-toasts) joins these presets to the API client with `apiToasts`.

## Content Components {#content-components}

| Component | Use |
|---|---|
| `Card`, `SectionHead`, `PageHeader`, `EmptyState`, `StatCard` | The structure of a page. `StatCard` takes `icon`, a glyph in a tinted tile on its right beside the label and the value, and `loading`, which shows a skeleton and sets `aria-busy`. The label and the hint stay on one line each and end in an ellipsis. `EmptyState` takes `title`, `description`, `actions` and `icon`, a picture above the title such as a lucide icon, which the kit hides from assistive technology. |
| `Timeline`, `Alert`, `StatusBadge`, `Badge` | State and history. |
| `Count` | A number in a neutral pill, beside a title or on a tab. |
| `Avatar` | A person: an image, or the initials. |
| `ListSkeleton`, `ChartSkeleton`, `TableSkeleton`, `MapSkeleton`, `BlockSkeleton` | The loading placeholder of one content shape. See [Loading Placeholders](#loading-placeholders). |
| `Skeleton`, `Spinner` | A bar for the kit's own parts, and a spinner for the app start screen. |
| `RelativeTime`, `CodePanel`, `CopyButton`, `QrCode` | Values: a time, code, a copy action and a code to scan. |

`SectionHead` puts a title, a description and actions in one head. It takes `title` (a node),
`level` (1, 2 or 3, default 2), `description`, `hint` (an info tooltip after the title), `status`
and `actions`. The actions are centred on the title line. The head is a size container: below
480 px of its own width, the actions move under the title. A `Card` with a `title` draws its head
with `SectionHead` at level 2, and takes `hint` and `status` for it. The title of a `Card` is a
node, so it can hold a link or a badge. In React, `CardFrameContext` with `createCardFrame()` lets
a frame, such as a console widget, take the head of the first titled `Card` inside it, so the
frame shows one head.

```tsx
<SectionHead level={2} title="Episodes" description="Published this week." actions={<Button size="sm">New</Button>} />
```

`Count` takes `value`, `label`, the unit for assistive technology, and `locale`. A number shows with
digit grouping, 0 included. `null` draws a placeholder of the pill size until the first answer, and
`undefined` draws nothing. The format follows `locale`, else the locale of the nearest
`FactsProvider`, else `en-US`:

```tsx
<SectionHead level={2} title="Episodes" status={<Count value={1284} label="episodes" />} />
```

`RelativeTime` takes `now`, `tickMs` (default 30 s, 0 is off) and `locale`. `Timeline` takes
`locale` too. The default `now` is the request time of the page until mount, then `Date.now`.
Both format with the locale and the time zone of the nearest `FactsProvider`, so the server render
and the hydration write the same text.

### Server Facts {#server-facts}

Both kits have `FactsProvider`. It holds the server facts of a page: the request time, the time
zone, the viewport and the locale. Its hooks are `useNow`, `useTimeZone`, `useViewport`,
`useLocale` and `useMounted`. Until mount they give the server facts, and after mount the live
browser values. The client adapters export the same names and wrap each page in the provider.
`browserTimeZone`, `viewportOfWidth`, `VIEWPORT_FROM`, `watchViewport` and `writeFact` are the
live helpers of the root export, with no UI library. [Client Apps](client-apps.md#server-facts)
lists the source of each fact.

The kit CSS spaces the blocks of a container. A `Tabs` panel puts 20 px between its children, and
a `Card` body puts 16 px, so a block of yours needs no margin of its own. A single `Select` hides
the arrow of the browser and draws a chevron in the text colour, the same in light and dark.

### Status Tones {#status-tones}

`StatusBadge`, `Alert` and `Timeline` take a `StatusTone`: `neutral`, `info`, `success`, `warning`
or `error`. `Badge` takes those tones and also `primary`, `secondary` and `tertiary`. The kit CSS
colours each tone with the status roles of the theme. The `error` tone and the `danger` button use
the `danger` roles.

### QR Codes {#qr-codes}

`QrCode` draws `value` as one SVG image (`role="img"`, `aria-label` from `label`). The modules are
dark on a white square with a four-module quiet zone, so a scanner reads it in both colour modes.
`size` is in CSS pixels (default 192) and `level` is `L`, `M`, `Q` or `H` (default `M`). The
`podcasts` admin shows a link to the feed that a phone app scans:

```tsx
import { QrCode } from '@launchwrighthq/ui/solid/qr';

<QrCode value="https://podcasts.example/feed.xml" label="Feed address" size={160} />;
```

`qrShape(text, level)` gives the `viewBox` and the path, for code that draws the image itself.

### Loading Placeholders {#loading-placeholders}

The kit has one loading placeholder for each content shape. Each one takes the size of the content
it stands for, so a card keeps its height when the data arrives. Both kits have the same five:

| Placeholder | Draws |
|---|---|
| `ListSkeleton` | `rows` rows (default 6) at the pitch of a bar list: a label bar, a value bar and the 6 px track. |
| `ChartSkeleton` | The axis, the tick bars and `legend` chips (default 3) at `height` (default 240 px). `kind` is `bars` (default), `line`, `funnel` or `spark`. |
| `TableSkeleton` | `rows` rows (default 8) inside a `<tbody>`, one bar per column at 60 % of the cell. `columns` is a count (default 4) or one entry per column with `width`, `align` and `blank`. |
| `MapSkeleton` | The land `paths`, or SVG `children`, of a map in the track colour, in a `width` by `height` view box. |
| `BlockSkeleton` | One block at `height`, for a shape that has no placeholder of its own. |

The root of each placeholder, except `TableSkeleton`, is `aria-busy`, and the grey marks are hidden
from assistive technology. `TableSkeleton` goes inside a `<table>` in place of the body, because it
draws a `<tbody>`. One shimmer animates every placeholder, and it stops under
`prefers-reduced-motion`. A read over content on screen keeps the content: `Card` with `refreshing`
dims its body to 60 % opacity under a 2 px bar at the top. The `podcasts` admin draws the episode
list before its first answer:

```tsx
import { Show } from 'solid-js';
import { Card, ListSkeleton } from '@launchwrighthq/ui/solid';

<Card title="Top episodes" refreshing={plays.loading && plays() !== undefined}>
  <Show when={plays()} fallback={<ListSkeleton rows={5} />}>
    {(rows) => <EpisodeBars rows={rows()} />}
  </Show>
</Card>;
```

## Navigation Components {#navigation-components}

`Tabs` takes `items` (`{ id, label, content, disabled?, count? }`), a `label` for the tab list, and
either `value` (the parent owns the selection) or `defaultValue`. `count` draws a `Count` after the
label of the tab. The arrow keys, Home and End move the
focus and select the tab, and only the selected tab is in the Tab order. A tab list wider than
its box scrolls in one row with no scrollbar: a vertical mouse wheel scrolls it sideways, the side
with hidden tabs fades, and the root carries that side in `data-overflow` (`start`, `end` or
`both`). A device with a fine pointer that hovers also shows a scroll button on that side; a touch
screen shows none, and the reader swipes. `Menu` is a menu button.
Its open list shows in the top layer at the trigger, like the `Popover` panel, so a row menu in a
table cell or a menu in a `Sheet` header shows in full. Escape and a pointer press outside close an
open menu, also when every item is disabled and no item takes the focus. `Breadcrumb`, `Pager` and `Stepper` show where the reader is. `pageWindow` is the rule that
`Pager` uses to choose the page numbers.

## Styling the Components {#styling-the-components}

Each component has class names from `kitClass`: `lw-<component>` for the root and
`lw-<component>__<part>` for another part. Each component imports the rules of its classes.
A theme adds classes with a `components` map. The kit reads the map of the nearest
`KitProvider`:

::: code-group

```tsx [Solid]
import { KitProvider } from '@launchwrighthq/ui/solid';

<KitProvider components={{ button: { root: 'rounded-full' } }}>
  <App />
</KitProvider>;
```

```tsx [React]
import { KitProvider } from '@launchwrighthq/ui/react';

<KitProvider components={{ button: { root: 'rounded-full' } }}>
  <App />
</KitProvider>;
```

:::

The override classes come after the kit classes. `KIT_PARTS` lists the parts of each component.

The `text` prop of `KitProvider` replaces the English default words of the kit. It takes a part
of `KitText`: `cancel`, `ok` and `typeToConfirm(phrase)`. A prop of a component, such as
`cancelLabel`, `okLabel` or `phraseLabel`, still wins over the kit text. `useKitText` reads the
words of the nearest `KitProvider`, and `DEFAULT_KIT_TEXT` holds the English words.

```tsx
<KitProvider text={{ cancel: 'Abbrechen', typeToConfirm: (p) => `${p} eingeben` }}>
  <App />
</KitProvider>;
```

`useKitClass` and `cx` build the classes of your own components in the same way.

## Plain HTML Pages {#plain-html-pages}

A page with no React and no Solid, such as a server page of forms and tables, uses the same kit
through `@launchwrighthq/ui/html`. You write the markup with the `lw-` classes and mark each
control with a `data-lw` attribute. `bind` finds the marked elements and gives each one the state
machine of the kit: the same focus, keyboard and ARIA rules, the same placement and the same toasts.

```ts
// apps/reports/src/page.ts
import '@launchwrighthq/theme-default/theme.css';
import '@launchwrighthq/theme-default/kit.css';
import { bind } from '@launchwrighthq/ui/html';

bind();
```

`bind(root?, options?)` wires `root` and everything below it. The default root is the whole page. It
returns the call that takes every handler off. Call `bind` again after new markup comes in: an
element that is bound keeps its one set of handlers. `options.text` replaces the English words, for
example `{ cancel: 'Abbrechen' }`, and `options.now` replaces the clock that gives today. Markup
that breaks a rule throws a `KitMarkupError`, which names the element and the fix.

### Dialogs and Confirmation {#html-dialogs}

```html
<button type="button" class="lw-button lw-button--primary lw-button--md" data-lw-open="rename">Rename</button>

<dialog data-lw="dialog" id="rename" data-lw-title="Rename the episode">
  <div class="lw-dialog__content"><label>Title <input name="title" /></label></div>
  <div class="lw-dialog__footer">
    <button type="button" class="lw-button lw-button--ghost lw-button--md" data-lw-close>Cancel</button>
  </div>
</dialog>

<form method="post" action="/episodes/delete" data-lw-confirm="Delete 3 episodes?" data-lw-danger>
  <button type="submit" class="lw-button lw-button--danger lw-button--md">Delete</button>
</form>
```

| Markup | Behavior |
|---|---|
| `data-lw-open="<id>"` on a button | Opens the dialog or the sheet with that `id`. |
| `<dialog data-lw="dialog">`, `<dialog data-lw="sheet">` | The content of the panel. `data-lw-title` is required. `data-lw-description` and `data-lw-size` are optional, and a sheet takes `data-lw-side`. |
| `data-lw-close` on a control in a dialog, a sheet or a popover | Closes it. |
| `data-lw-confirm="<title>"` on a form | Asks before the form goes. The form then goes with the button that the reader pressed. |
| `data-lw-danger`, `data-lw-confirm-text`, `data-lw-confirm-label`, `data-lw-confirm-phrase` on that form | The red button, the description, the label of the confirm button and the phrase to type. |

### Menus, Tabs and Small Overlays {#html-controls}

The markup is the markup that the React kit draws. `bind` adds the ids, the roles and the marks, so
you write only the classes:

```html
<div class="lw-menu" data-lw="menu">
  <button type="button" class="lw-menu__trigger">Actions</button>
  <ul class="lw-menu__list" hidden>
    <li><button type="button" class="lw-menu__item" data-lw-value="edit"><span class="lw-menu__label">Edit</span></button></li>
    <li class="lw-menu__separator"></li>
    <li><button type="button" class="lw-menu__item lw-menu__item--danger" data-lw-value="delete"><span class="lw-menu__label">Delete</span></button></li>
  </ul>
</div>

<div class="lw-tabs" data-lw="tabs">
  <div class="lw-tabs__list" aria-label="Episode">
    <button type="button" class="lw-tabs__tab" data-lw-value="notes">Notes</button>
    <button type="button" class="lw-tabs__tab" data-lw-value="plays">Plays</button>
  </div>
  <div class="lw-tabs__panel">The notes</div>
  <div class="lw-tabs__panel">The plays</div>
</div>
```

| `data-lw` | Parts, in order | Options |
|---|---|---|
| `menu` | `.lw-menu__trigger`, `.lw-menu__list` | A row takes `role="menuitemcheckbox"` or `role="menuitemradio"` with `aria-checked`. A second `.lw-menu__list` in the `<li>` of a row is its sub-menu. The root takes `data-lw-side` and `data-lw-align`. |
| `tabs` | `.lw-tabs__list` with the tabs, then one `.lw-tabs__panel` per tab | `aria-selected="true"` marks the first tab to show. |
| `tooltip` | The trigger, `.lw-tooltip__bubble`, both in a `.lw-tooltip` | `data-lw-side` |
| `popover` | `.lw-popover__trigger`, `.lw-popover__panel`, both in a `.lw-popover` | `data-lw-side`, `data-lw-align` |
| `collapsible` | `.lw-collapsible__trigger`, `.lw-collapsible__panel`, both in a `.lw-collapsible` | `aria-expanded="true"` starts it open. |

Give each closed list, bubble and panel the attribute `hidden`, so it does not show before the
script runs. A menu row is a button or a link, and a key that chooses it also presses it. The menu
sends the event `lw:select` with `{ value, checked }`, and the tabs send `lw:change` with
`{ value }`. `value` is the `data-lw-value` of the row or the tab.

### Date Ranges and Toasts {#html-date-range}

```html
<label for="period">Published</label>
<input id="period" name="period" data-lw="date-range" list="ranges" data-lw-time-zone="Europe/Berlin" />
<datalist id="ranges">
  <option value="last7">Last 7 days</option>
  <option value="lastMonth">Last month</option>
  <option value="all">All time</option>
</datalist>
```

The panel of `DateRangeFilter` takes the place of the input. The input keeps its name and holds
`from/to` as two ISO instants, so the form sends it. `to` is the first instant after the range, and
an empty value is no range. Apply sends the native events `input` and `change`.

The options of the `<datalist>` are the ready ranges: `today`, `yesterday`, `last7`, `last30`,
`last90`, `thisMonth`, `lastMonth` and `all`. `min` and `max` take a day as `YYYY-MM-DD`. The time
zone is the zone of the browser without `data-lw-time-zone`, and the language is the nearest `lang`.

`window.lw.toast({ tone, text })` shows a toast while a root is bound. It takes the fields of the
[toast store](#the-toast-store), with the sentence in `text`:

```js
window.lw.toast({ tone: 'success', text: 'Episode saved.' });
```

## Moving From a Hand-Made Admin Kit {#moving-from-a-hand-made-admin-kit}

Many admins start with a folder of hand-made components over Radix, shadcn and AG Grid. These tables
map each import of a hand-made admin kit to its framework import. A hand-made kit often builds one
control from many parts, such as `DialogTrigger` and `DialogContent`. The framework component is one
element with props, so its row names the prop that replaces the parts.

`ui` stands for `@launchwrighthq/ui/react`, `console` for `@launchwrighthq/console/react` and
`charts` for `@launchwrighthq/console/react/charts`.

### Overlays and Feedback {#moving-overlays}

| Hand-made import | Framework import | What changes |
|---|---|---|
| `Dialog`, `DialogTrigger`, `DialogContent`, `DialogHeader`, `DialogTitle`, `DialogDescription`, `DialogFooter`, `DialogClose` | `Dialog`, `DialogHeader`, `DialogBody`, `DialogFooter` from `ui` | The parent holds `open` and `onClose`. `title` and `description` are props. |
| `Sheet` and its parts | `Sheet`, `SheetHeader`, `SheetBody`, `SheetFooter` from `ui` | `side` and `size` are props of `Sheet`. |
| `AlertDialog` and its parts | `ConfirmDialog` from `ui` for a question, `AlertDialog` from `ui` for a notice | `confirmLabel`, `danger` and `onConfirm` replace the action parts. |
| `ConfirmProvider`, `useConfirm` | `ConfirmProvider`, `useConfirm` from `ui` | |
| `RejectReasonDialog` | `ReasonDialog` from `ui` | `minLength` sets the shortest reason. |
| `Popover`, `PopoverTrigger`, `PopoverContent` | `Popover` from `ui` | `label` is the trigger, and the children are the panel. |
| `Tooltip`, `TooltipTrigger`, `TooltipContent`, `TooltipProvider` | `Tooltip` from `ui` | `content` is a prop, and the child is a function that gets the trigger props. No provider. |
| `DisabledHint`, `Guarded` | `Guarded` from `ui` | |
| `InfoTooltip` | `InfoTooltip` from `ui` | |
| `OverflowTooltip`, `useOverflowTooltip` | `OverflowText` from `ui`, `CutText` from `console` for a cell | |
| `DropdownMenu` and its parts | `Menu` from `ui` | `items` replaces the parts: rows, groups, separators, check rows, radio rows and sub-menus. |
| `Toaster`, `onToast` | `Toaster`, `createToastStore`, `toastPresets` from `ui` | |
| `AlertBanner` | `Alert` from `ui` | The solid banner is the tone `critical`. |
| `Collapsible`, `CollapsibleTrigger`, `CollapsibleContent` | `Collapsible` from `ui` | `title` is a prop. |
| `ProgressBar`, `Progress` | `ProgressBar` from `ui` | |
| `LoadingPill`, `OnlinePill` | `LoadingPill`, `LivePill` from `ui` | |

### Forms and Inputs {#moving-forms}

| Hand-made import | Framework import | What changes |
|---|---|---|
| `Button`, `buttonVariants` | `Button` from `ui` | `href` draws a link in the look of a button. |
| `Field`, `FieldError`, `Label` | `Field` from `ui` | `label` and `error` are props. |
| `NumberField` | `NumberField` from `ui` | |
| `Input`, `Textarea` | `Input`, `Textarea` from `ui` | Each one can draw its own `label`, `hint` and `error`. |
| `Checkbox`, `Switch` | `Checkbox`, `Toggle` from `ui` | |
| `RadioGroup`, `RadioGroupItem` | `RadioGroup` from `ui` | `items` replaces the parts. |
| `Select` and its parts, `FilterSelect` | `Select` from `ui` | `options` replaces the parts. |
| `SearchableSelect`, `CountrySelect`, `LanguageSelect` | `SearchableSelect` from `ui` | The product gives the list of countries or languages in `options`. |
| `FilterMultiSelect` | `MultiSelect` from `ui` | |
| `ToggleGroup`, `OptionSwitch`, `ViewToggle` | `ToggleGroup` from `ui` | `look` picks the shape. |
| `FormSection` | `FormSection` from `ui` | |
| `focusFirstField` | `startControl` from `ui` | `Dialog` and `Sheet` move the focus with no call. |

### Content and Display {#moving-content}

| Hand-made import | Framework import | What changes |
|---|---|---|
| `Card`, `CardContent`, `SectionCard` | `Card` from `ui` | `title`, `description` and `actions` draw the head. |
| `Badge`, `badgeVariants` | `Badge` from `ui` | |
| `StatusBadge`, `toneVariant` | `StatusBadge` from `ui` | |
| `TagChip`, `tagTone` | `TagChip` from `ui` | |
| `Avatar`, `AvatarImage`, `AvatarFallback`, `PersonAvatar` | `Avatar` from `ui` | The initials show when the image fails. |
| `Timeline` | `Timeline` from `ui` | |
| `CodePanel` | `CodePanel` from `ui` | |
| `CopyButton`, `IdCopy` | `CopyButton` from `ui`, the cell kind `id` in a grid | |
| `DetailHead`, `Detail` | `DetailHead`, `DetailList` from `ui` | `DetailList` takes all rows in `items`. |
| `ListGroup`, `ListGroupItem` | `ListGroup`, `ListGroupItem` from `ui` | |
| `Separator` | `Separator` from `ui` | |
| `EmptyState`, `MessageScreen` | `EmptyState` from `ui` | `code` draws the figure of a status screen. |
| `PageHeader` | `PageHeader` from `ui`, `PageHeader` from `console` on a console page | |
| `Breadcrumb` and its parts | `Breadcrumb` from `ui` | |
| `NumberedPager` | `Pager` from `ui` | |
| `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent` | `Tabs` from `ui` | `items` holds each label and its content. |
| `Stepper`, `StepProgress`, `StepIcon` | `Stepper` from `ui` | |
| `RelativeTime` | `RelativeTime` from `ui` | |
| `CountUp` | `CountUp` from `ui` | |
| `Carousel` | `Carousel` from `ui` | |
| `PhoneFrame`, `DesktopFrame`, `DeviceToggle` | `PhoneFrame`, `DesktopFrame`, `DeviceToggle` from `ui` | |
| `Spinner` | `Spinner` from `ui` | |
| `Skeleton`, `RowsSkeleton`, `ValueSkeleton`, `TableSkeleton` | `BlockSkeleton`, `ListSkeleton`, `Skeleton`, `TableSkeleton` from `ui` | |

### Charts and Figures {#moving-charts}

| Hand-made import | Framework import | What changes |
|---|---|---|
| `TimeSeries`, `StackedBars`, `Sparkline` | `TimeSeries`, `StackedBars`, `Sparkline` from `charts` | |
| `ChartFrame`, `ChartLegend`, `ChartTooltipContent`, `CartesianChart` | `ChartFrame` from `charts` | The frame draws the legend and the tooltip box. |
| `CHART_PALETTE`, `paletteColor`, `seriesColor` | `CHART_COLORS` from `charts` | |
| `FunnelChart` | `FunnelChart` from `charts` | |
| `BarList` | `BarList` from `console` | |
| `StatCard` | `StatCard` from `ui` | |
| `StatStrip`, `StatCells`, `StatStripBox` | `StatStrip` from `console` | |
| `CounterGroup` | `CounterGroup` from `console` | |
| `Compare`, `changeOf` | `Compare`, `changeOf` from `console` | |
| `ShareFigure`, `CellShare` | `ShareFigure` from `console` | |
| `RangeSelect`, `RANGES` | `RangeSelect`, `RANGES` from `console` | |
| `WorldMap` | The default export of `@launchwrighthq/console/world-map` | |

### Grids and Dashboards {#moving-grids}

| Hand-made import | Framework import | What changes |
|---|---|---|
| `DataGrid`, `GridHeader`, `GridPaginationFooter`, `TableSettingsMenu` | `DataGrid` from `console`, `EndpointGrid` for an endpoint | The grid draws its head, its pager and its column menu. |
| `GridToolbar`, `ApplyFiltersButton` | The props `search`, `filters` and `toolbar` of `DataGrid` | A filter applies at once. |
| `useColumnPersistence` | `DataGrid` from `console` | The prop `id` of the grid names the saved layout. |
| `CountCell`, `PercentCell`, `DateCell`, `RelativeTimeCell`, `LabelCell`, `CopyTextCell`, `ExternalLinkCell`, `TextCell`, `UsdAmount` | The column `kind` of `DataGrid` | The kinds are `number`, `percent`, `date`, `relative`, `status`, `copy`, `link`, `text` and `money`. |
| `formatCount`, `formatPercent`, `isPresentValue` | `formatCell`, `isBlank` from `console` | |
| `RowActions` | The prop `rowActions` of `DataGrid` | It returns a list of `RowAction`. |
| `LoadFailed`, `ReadFailure` | `LoadFailure`, `ReadFailure` from `console` | |
| `Table` and its parts | `DataGrid` from `console` | Fixed rows go into `rows`. |
| `Dashboard`, `Board`, `WidgetDrawer`, `useDashboardLayout` | `WidgetBoard`, `defineWidget` from `console` | Edit layout on the board shows, hides and moves the widgets, and the board saves the layout. |
| `WidgetFrame`, `useOwnRange` | `WidgetFrame`, `useWidgetData` from `console` | |

These parts of a hand-made kit have no framework import: `CardGrid`, `EntityDialog`, `Show`,
`AssetUpload` with `CropDialog`, and `DeviceStage` with the other page previews. A part that holds
product data, such as a picker of the customers or a card of one product page, also stays in the
product. Build it from the components above.

## Browsing the Kit {#browsing-the-kit}

The Kit section of the Lab app shows each kit component with a live preview, a props panel, the
code and a props table. Run `lw lab open` and open `/lab/kit/`. The frame renders through an app
of the `podcasts` project, so the episode page sees the buttons and dialogs in its own theme. Each
component has one story per kit, in `@launchwrighthq/ui/solid/stories` and
`@launchwrighthq/ui/react/stories`. A project with a console also sees the parts of the console, such
as the charts and the grid. A project adds its own components with `defineStory` from
`@launchwrighthq/ui/stories`. [Lab](../digging-deeper/lab.md#the-kit-section) explains the story
files and the controls.

The docs site has one page per component and kit, with each preset live and its code: the
[component pages](../components/index.md) of the Admin kit (React) and the Client kit (Solid).
`pnpm lw-docs gen` writes these pages from the stories of each kit, with the props table from the
controls of the story. A new story gets its page and its sidebar entry with no docs change. The
[example apps](examples.md) show every component inside a running console and client.

## Testing {#testing}

The toast store has no UI and no DOM, so a plain unit test covers it. This test checks that two
network failures show one toast, and that a response clears it:

```ts
// apps/client/tests/unit/toasts.test.mts
import { createToastStore, toastPresets } from '@launchwrighthq/ui';
import { describe, expect, it } from 'vitest';

describe('the network toast', () => {
  it('shows one toast for two failures and clears it on a response', () => {
    const store = createToastStore();
    const presets = toastPresets(store);

    presets.network();
    presets.network();
    expect(store.list()).toHaveLength(1);

    presets.reachable();
    expect(store.list()).toHaveLength(0);
  });
});
```

The tests of the module render each component to a string in a `node` project and check roles and
ARIA attributes. A `dom` project runs the keyboard, overlay and scroll lock tests in jsdom. One
of them drives a state machine alone with a list of keys, then presses the same keys in the Solid
and the React control, and expects each kit to show the state of the machine after each key.

## Reference {#reference}

- [Module ui](../reference/modules/ui.md): the exports, the components and the config key.
- [Themes](themes.md): the tokens and CSS that the components read.
- [Client Apps](client-apps.md): the apps that use the kit.
- [Modals](../digging-deeper/modals.md): the arbiter that reads the overlay stack.
