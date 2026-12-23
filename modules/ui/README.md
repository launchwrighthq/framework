# ui

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/ui` turns one seed colour into every colour role, light and dark. It writes the
roles as `--lw-*` CSS variables and as a Tailwind 4 map. It gives the theme plugin API and two
component kits (Solid and React) that read the same variables. The brand build moved to the `brand`
module (spec 2.33).

## What it gives

| Export | Runs in | Content |
|---|---|---|
| `@launchwrighthq/ui` | Node and browser | contrast check, `KIT_CSS`, `KIT_LAYER`, `CONSOLE_LAYER`, `LAYER_ORDER`, `layeredCss`, `uiProvider`, `THEME`, toast store, `createStaleReload` |
| `@launchwrighthq/ui/theme` | Node and browser | `defineTheme`, `themeProvider`, `buildTokens`, `renderCss`, `themeCss`, `tailwindTheme`. Only this path loads the colour scheme library |
| `@launchwrighthq/ui/qr`, `@launchwrighthq/ui/solid/qr`, `@launchwrighthq/ui/react/qr` | browser and SSR | `qrShape`, and the `QrCode` component of each kit. Only these paths load `qrcode-generator` |
| `@launchwrighthq/ui/brand` | Node | theme package load, theme CSS write and check, the theme skeleton |
| `@launchwrighthq/ui/solid` | browser and SSR | Solid kit and `createToastStore`; compile it with `vite-plugin-solid` |
| `@launchwrighthq/ui/react` | browser and SSR | React 19 kit and `createToastStore` (no kernel import, so a browser bundle takes the store from here) |
| `@launchwrighthq/ui/html` | browser | `bind`, which gives plain markup with `data-lw` attributes the kit machines, and `window.lw.toast`; no UI library import |
| `@launchwrighthq/ui/stories` | Node and browser | the story format of the Lab Kit section: `defineStory`, the controls (`text`, `number`, `boolean`, `select`, `multi`, `color`, `date`, `json`, `action`), `presetProps`, `checkStories`; no UI library import |
| `@launchwrighthq/ui/solid/stories`, `@launchwrighthq/ui/react/stories` | browser | `stories`: one story per kit component, for the Lab Kit section; no runtime export imports them |

Both kits have the same components under the same names and props (Solid takes `class`, React
`className`). Each kit component has the same classes (`kitClass`), so one stylesheet styles both
kits (see CSS). `KitProvider` adds the classes of a theme's `components` map. Its `text` prop replaces the
English default words of the kit (`KitText`: `cancel`, `ok` and `typeToConfirm(phrase)`), such as
for an app in another language. `useKitText` reads them, and `DEFAULT_KIT_TEXT` holds the defaults.

The `platform` prop of `KitProvider` takes a `KitPlatform`: `haptic(kind)`, `insets()`,
`onBack(handler)` and the optional `onInsets(listener)`. `kitPlatform(platform())` of
`@launchwrighthq/client` gives one. With it, a `Button` or a `Toggle` with `haptic` fires the
`selection` haptic, and `--lw-inset-top` and `--lw-inset-bottom` also hold the bars of the host.
The back button of the host closes the top `Dialog`, `Sheet` or `FullScreen`, or calls its `onBack`,
and it calls the `BackButton` of the page when no overlay is open. Without a platform there are no haptics, and the
insets are the safe area of the browser. An inner `KitProvider` without `platform` keeps the outer
one. `useKitPlatform` and `useHostBack(handler)` give a product component the same.

`Button`, `Badge` and `Chip` take `skin`: the name of a look that the theme or the product CSS
draws under the class `lw-button--<skin>`. The kit has no skin of its own.

The state and the keyboard rules of `SearchableSelect`, `Menu`, `Tabs`, `Popover`, `Tooltip`,
`CopyButton` and the Escape and Tab rule of every overlay live once, in the state machines of
`src/services/machines/`. A machine imports no UI library. Each kit binds it (`useKitMachine` in
React, `bindKitMachine` in Solid) and keeps only the markup, the ids and the DOM focus, so a fix
of a keyboard rule reaches both kits.

| Group | Components |
|---|---|
| Controls | `Button`, `Input`, `Textarea`, `NumberField` (step buttons and a unit), `Select`, `Checkbox`, `Toggle`, `Field` (label, hint and error around any control), `FormSection` (a titled group of fields), `Slider` (a native range input), `PickerField` (a value that opens its list) |
| Choice | `SearchableSelect` (a combobox that filters by every word, without case and accents, for one value or for several as chips), `MultiSelect` (chips and a list of check boxes), `ToggleGroup` (`aria-pressed` buttons, with icons), `RadioGroup` (native radios in a `fieldset`), `CodeInput` (one-time code), `Chip`, `ChoiceTile` and `ChoiceTileRow`, `OptionRow` and `OptionRows` |
| Dates | `Calendar` (one day or a range), `DateInput` (a typed date with a calendar, and a time with `withTime`), `DateRangeFilter` (presets, two typed ends and a calendar) |
| Overlays | `Dialog`, `Sheet`, `FullScreen`, `Popover`, `ReasonDialog`, `ConfirmDialog`, `AlertDialog`, `Toaster`, `Guarded`, `Tooltip`, `InfoTooltip`, `OverflowText` |
| Content | `Card`, `PageHeader`, `EmptyState`, `Timeline`, `StatCard`, `StatusBadge`, `Alert`, `Badge`, `Count`, `TagChip`, `Avatar`, `RelativeTime`, `CountUp`, `CodePanel`, `CopyButton`, `QrCode`, `DetailHead`, `DetailList`, `ListGroup`, `Separator`, `PhoneFrame`, `DesktopFrame`, `DeviceToggle`, `Countdown`, `CheckMark`, `FitText`, `Divider`, `ListRow`, `Accordion` |
| Loading | `ListSkeleton`, `ChartSkeleton`, `TableSkeleton`, `MapSkeleton`, `BlockSkeleton`, `StatCard` with `loading`; `Skeleton` and `Spinner` for the kit and the app start screen; `AppLoader`, the one loader of an app |
| Navigation | `Tabs`, `Menu`, `Breadcrumb`, `Pager`, `Stepper` |
| Client | `BackButton`, `BottomNav`, `TopBar`, `PageIndicator`, `ScrollRow`, `ScrollToTop`, `Carousel`, `Image`, `ContentSwap` |

`Calendar` holds days as `YYYY-MM-DD` strings, and `mode="range"` holds `{ first, last }`. It is a
`grid` with one tab stop. The arrows, Page Up, Page Down, Home and End move the focus, and Shift with
Page Up or Page Down moves it a year. `months={2}` shows two months side by side from 640 px. The
names and the first weekday come from `Intl` in the locale of the page or of the `locale` prop.

`DateInput` reads the date shape of the locale, `YYYY-MM-DD` and month names. Its value is a day, or
a UTC ISO instant with `withTime`. A wrong text stays in the field with its fault, and the value is
null. `DateRangeFilter` holds `{ from, to, preset }`: two UTC instants, with `to` outside the range.
The caller gives `presets`, and `PRESET_DAYS` holds the days of the common ones. Only Apply calls
`onChange`. The trigger names the zone when `timeZone` is not the zone of the browser. Under 640 px
the panel is a bottom sheet with one month.

The date rules have no UI library: `rangeOfDays` and `daysOfRange` turn days into instants in a zone
and back, also on days of 23 and 25 hours. `presetRange` gives the instants of a preset, and
`parseDateText` reads a typed date. The root and both kits export them. The words of the three
components are part of `KitText`, and `DATE_WORDS` holds their defaults.

The kit owns one loading placeholder per content shape, and each one takes the size of the content
it stands for. `ListSkeleton` draws `rows` rows (default 6) at the pitch of a bar list: a label bar,
a value bar and the 6 px track. `ChartSkeleton` draws the axis, ghost bars (`kind="bars"`), a ghost
line (`line`), a ghost funnel (`funnel`) or a bare line (`spark`), with the tick bars and `legend`
chips, at `height` (default 240 px). `TableSkeleton` draws `rows` rows inside a `<tbody>`, one bar
per column at 60 % of the cell; `columns` is a count or one entry per column with `width`, `align`
and `blank`. `MapSkeleton` draws the land `paths` (or SVG `children`) of a map in the track colour
in a `width` by `height` view box. `BlockSkeleton` draws one block at `height`. Each root is
`aria-busy`. One shimmer animates every placeholder, and it stops under `prefers-reduced-motion`.
`Card` with `refreshing` keeps its body at 60 % opacity under a 2 px bar at the top while a read
runs again.

`ReasonDialog` asks for the reason of an audited write: its confirm button stays off until the
reason has `minLength` characters (default 1), and `onConfirm` gets the trimmed text.
`ConfirmDialog` and `AlertDialog` are `Dialog` with `role="alertdialog"`. `ConfirmDialog` has
Cancel and a confirm button (`danger` makes it red), the focus starts on Cancel, and the confirm
button shows busy until the promise of `onConfirm` settles. With `phrase`, the dialog shows a
text field (`phraseLabel`, default `typeToConfirm` of the kit text) that takes the focus, and the
confirm button stays off until the typed text equals the phrase exactly. `AlertDialog` has one button
(`okLabel`, default `ok` of the kit text) that calls `onClose`. The Cancel label is `cancelLabel`,
default `cancel` of the kit text. `Dialog` takes `role` (`dialog` or `alertdialog`).
The tab list of `Tabs` keeps one row and scrolls inside itself when its tabs overflow. Then the
root gets `data-overflow` (`start`, `end` or `both`: the sides with hidden tabs), the list fades
on those sides, and a scroll button (`lw-tabs__scroll`, `data-side`) shows on each. The scroll
buttons are hidden from assistive technology and stay out of the Tab order, because the arrow keys
reach every tab. A selected tab that the list cuts scrolls into view in the list only. `variant` is
`line` (default), `pills` or `vertical`: a vertical list also takes the up and down arrows, and it is
a row on a narrow screen. With `keepPanels`, an opened panel stays mounted and keeps its state. The items
of a `ToggleGroup` wrap in a narrow parent. With `fold`, one `Select` takes the place of a row that
does not fit. `look` sets the size: `bar` (32 px), `field` (36 px) or `compact` (28 px items in one
frame). An item with an `icon` shows its label as a tooltip, and an item with `unavailable` shows
the reason and gives no change.

`Select` keeps the native `<select>` as its control, so a form, `onChange` and `event.target.value`
work as on any select. It opens its own list in place of the list of the browser. With `multiple`
or `size` it stays the plain list of the browser. An option of the three selects takes `group`,
`icon`, `note`, `count` and `disabled`. `anyLabel` of `Select` adds a first row that clears the
choice. `SearchableSelect` takes `multiple`, `maxChips`, `search(query, signal)` for options from a
server, and `onEndReached(query, count, signal)` for the next page. A newer query aborts `signal`.

An item of `Tabs` takes `count`, which draws a `Count` after its label.

`Count` draws `value` in a neutral `Badge` with digit grouping and tabular figures, 0 included.
`null` draws a placeholder of the pill size until the first answer, and `undefined` draws nothing.
`label` is the unit for assistive technology: "projects" reads "1,284 projects". The format follows
`locale`, else the locale of the nearest `FactsProvider`, else `en-US`.

The open list of `Menu` and the open panel of `Popover` show in the top layer
(`popover="manual"`) with `position: fixed` at the trigger, so a table cell, a scroll box or a
`Sheet` does not clip them. The panel goes 4 px under the trigger at its left
edge, at its right edge when the panel would cross the right viewport edge, above it when the
panel would cross the bottom edge and the space above is larger, and 8 px from each viewport edge.
The panel follows its trigger on each scroll and resize, and carries the sides it took in
`data-side` (`below`, `above`, `left`, `right`) and `data-align` (`start`, `center`, `end`).

Every floating panel of the kit takes its place from `placePanel(anchor, panel, options?)` of
`src/services/placement.mts`, on `@floating-ui/dom`. Call it after the panel is in the document and
visible. It shows the panel in the top layer and returns the cleanup. The options are `side`
(default `bottom`), `align` (default `start`), `gap` (default 4 px) and `matchWidth`, which makes
the panel at least as wide as the anchor.

With `children`, `Menu` is the context menu of them, and `label` is its accessible name. A right
click, the menu key and a long press of 500 ms open it at that point. It shows no trigger button, so
give the same actions another way too.

`src/services/gestures/` holds the drags of the kit, and both kit entries export them:
`bindAxisLock`, `bindDragScroll`, `bindPull`, `bindEdgeDismiss`, `bindBackSwipe` and `bindLongPress`.
Each binder takes an element and returns the stop call. Its rules are pure functions beside it, right in both reading
directions. The first 24 px at the leading screen edge belong to the back swipe. A finger drags
only what has no scroll left in that direction. `data-lw-no-drag` keeps every gesture off an element.

`BottomNav` and `TopBar` keep clear of the safe area through `--lw-inset-bottom` and `--lw-inset-top`.
A fixed `BottomNav` keeps its own place in the page, so it covers no content. `onSelect` takes the
place of the link of an item, and a click with a modifier key still opens the link. `TopBar` sets
`data-scrolled` when the page moves under it. `TopBar` and `ScrollToTop` follow the nearest
scrolling ancestor, then the element with `data-lw-scroll-root`, then the window. A page with a
bottom bar sets `--lw-scroll-to-top-offset` to lift the button over it.

`ScrollRow` and `Carousel` scroll natively, so a finger, a trackpad and right-to-left pages need no
code. The mouse drags them through `services/gestures/drag-scroll.mts`. The page buttons of
`ScrollRow` move by the whole items that fit. `Carousel` draws every slide in the page, and the
slides off the screen are `inert`. With `autoplayMs` it has a pause button. The clock keeps its time
and stands still under the pointer, on the keyboard focus, during a drag, on a hidden page and off
the screen. Reduced motion starts the carousel paused. After a press on play, the pointer and the
focus do not hold it.

`Image` keeps the `ratio` of its frame (default `16 / 9`) before it loads. When a candidate of
`srcSet` does not load, it takes `src`, and then `fallback`. `fit="auto"` crops art up to a third and shows
other art whole over a blurred copy. `ContentSwap` draws `children(key)`. It keeps the old key while
the old content fades out, and it holds that height until `ready` is true.

`Chip`, `ListRow` and `OptionRow` are a button with a press handler, a link with `href`, and plain text
without both. `Chip` with `skin="x"` gets the class `lw-chip--x` for the CSS of the product. The rows of
`<OptionRows kind="choice">` are native radios, so the arrow keys move the choice. `onPick` also fires
on the row that is already selected. On a touch screen each of these controls takes a press in an area
of `--lw-hit` at least. `ChoiceTile` with an `input` in its children is the label of that input.
`PickerField` opens nothing itself: the caller opens a `Sheet` in `onOpen` and passes `open`.

`Input` with `type="search"` shows a clear button while it holds a text. The button fires `input`, so
the handler of the caller runs. `Textarea` with `autoGrow` grows from `rows` (default 1) to `maxRows`
(default 6), then it scrolls. `ToggleGroup` with `look="segmented"` is one track with a raised item,
and `fullWidth` gives the items one width.

Mount `AppLoader` once and pass every wait to `waiting`. It shows after `delayMs` (400) and stays for
`minSeenMs` (450) at least. It leaves after `ceilingMs` (60 000) of one wait and calls `onCeiling`. The
time of a hidden page does not count. `Countdown` takes its digits and unit names from `Intl`, and its
figures keep their order in a right-to-left page. `FitText` shrinks one line to `minScale` (0.8) of
its font size, then the line wraps. `Accordion` keeps one section open, or several with `multiple`.

`QrCode` draws `value` as one SVG image (`role="img"`, `aria-label` from `label`), dark modules on
a white square with a 4-module quiet zone, so a scanner reads it in both colour modes. It takes
`size` (CSS pixels, default 192) and `level` (`L`, `M`, `Q`, `H`, default `M`). `qrShape(text,
level)` gives the `viewBox` and the path. The encoder is `qrcode-generator` (MIT, no dependencies).
`RelativeTime` takes `now` (default: the request time of the page until mount, then `Date.now`),
`tickMs` (default 60 s, 0 is off) and `locale`. The exact time is its tooltip, and all texts of one
interval share one timer. `Timeline` takes `locale` too. With `groupBy="day"` it puts one head over
the events of a day, and an event takes `badge`, `aside`, `focused` and `onOpen`. Both format with
the locale and the time zone of the nearest `FactsProvider`, so the server and the hydration
write the same text.

Both kits have `FactsProvider`, which holds the server facts of the page (request time, time
zone, viewport, locale). Its hooks are `useNow`, `useTimeZone`, `useViewport`, `useLocale` and
`useMounted`. Until mount they give the server facts, and after mount the live browser values.
The client adapters export the same names. `browserTimeZone`, `viewportOfWidth`, `VIEWPORT_FROM`,
`watchViewport` and `writeFact` are the UI-free live helpers of the root export.
`StatusBadge`, `Alert` and `Timeline` take a `StatusTone`: `neutral`, `info`, `success`,
`warning` or `error`. `Badge` takes those tones too, and `primary`, `secondary` and `tertiary`.
`Badge` and `StatusBadge` take `variant` (`solid`, `soft` or `outline`) and `size` (`sm` or `md`).
A `TagChip` picks its tone from its `value`, so a tag looks the same on every page.
The kit CSS colours each status tone with its status roles (see Tokens): `error` takes the
`danger` roles, and so does the `danger` button.

`Button` with `href` renders a link. With `loading` it blocks clicks at once. Its spinner shows after
200 ms, stays for 400 ms at least, and changes no width. The sizes `icon`, `icon-sm` and `icon-xs`
are squares, so give them an `aria-label`.

`Field`, `Input`, `Textarea` and `NumberField` take `tip`, `aside`, `labelHidden` and `reserveLine`.
An error takes the place of the hint. `reserveLine` keeps an empty line under the control and
announces the error there, so the form does not move. It is off by default. `count` shows the
characters used: a limit for `Input` and `Textarea`, and `{ length, max }` for `Field`. `Input` also
takes `prefix`, `suffix`, `icon` and `end`. `FormSection` draws a `frame` or a `card`, with one or
two `columns`.

Both kits draw their glyphs with lucide (`lucide-react`, `lucide-solid`), one import per icon, so
a bundle holds only the icons it uses. `Button` takes `icon`, a leading icon such as `<Plus />` of
lucide on a create action. A single `Select` hides the arrow of the browser and draws a lucide `ChevronsUpDown`
(part `chevron`) in its part `control`. `Select` takes `error` as `Input` does: the message shows
under the select (part `error`, `role="alert"`), and the select gets `aria-invalid` and
`aria-describedby`. `Alert` draws the icon of its tone (part `icon`). `icon` replaces it, and
`icon={null}` draws none. The `critical` tone of `Alert` is one solid line for an outage. `Breadcrumb` puts a chevron
(part `separator`) between two items, `Pager` puts chevrons on Previous and Next, a done step of
`Stepper` shows a check (with `onPick` it is a button, and `failed` puts a message on a step), `CopyButton` shows a copy icon and then a check, and the close buttons
of `Sheet` and `Toaster` and the `InfoTooltip` button draw lucide icons.

`StatCard` takes `icon`: a glyph in a 40 px tile, tinted with the primary role, on the right of
the card. It also takes `tip`, `live`, `action`, `secondary` (one line or several), `chart` and `ring`.
`EmptyState` takes `icon`: a picture above the title (part `icon`), such as a lucide
icon, hidden from assistive technology. `code` puts a large figure such as `404` in its place.
`PageHeader` takes `titleAdornment` and `loading`, a thin bar over the header. `PhoneFrame` and
`DesktopFrame` lay their children out at the device size and scale them to the column. The kit CSS spaces the blocks of a container: a `Tabs` panel puts 20 px between its
children, and a `Card` body puts 16 px. A product block in either needs no margin of its own. A badge
is a pill, and a disabled control shows at 0.5 opacity.

### Overlays

`Dialog`, `Sheet` and `Popover` record themselves in one overlay stack while open. Other code
reads it: `hasOpenOverlay()`, `openOverlayCount()`, `subscribeOverlays(listener)`, and in React
`useHasOpenOverlay()`, in Solid `createHasOpenOverlay()`. The modal arbiter of `modals` reads it
for its gate. The root export `@launchwrighthq/ui` has the stack too, with no DOM code.

| Rule | Behavior |
|---|---|
| Escape | Closes the newest overlay only (`isTopOverlay`). A dialog over a sheet closes first. |
| `exclusive` | A `Sheet` with `exclusive` closes every other open overlay before it opens (`dismissOtherOverlays`). |
| Focus | A modal overlay moves the focus in, keeps Tab inside and gives the focus back on close, unless the focus is already in another open modal panel. |
| Scroll lock | `Dialog` and `Sheet` call `lockScroll()`. The lock is reference counted, sets `overflow-y: hidden` on the element with `data-lw-scroll-root` (else the root element), and puts the old inline value back on the last release. |

`Sheet` takes `side` (`right` by default, `left` or `bottom`), `closeLabel` and `size`. `size` is the
width of a left or right sheet: `sm` 384, `md` 448, `lg` 512, `xl` 576, `2xl` 672 or `3xl` 768 px.
The default is `md`. A narrower screen gets the full width.

With `drag`, a drag to its edge closes the `Sheet`, and so does a swipe from the leading screen edge.
A finger drags the whole sheet, and the mouse drags its head. The close guards run, and the sheet
goes home when one refuses. `centred` puts the sheet in the middle of the screen from 640 px on, and
at the bottom under that width. `ground` fills the panel behind the content, such as with a picture.
`onBack` draws a back button for a sheet with several steps. `FullScreen` is a modal layer over the
whole screen with `FullScreenBody` and `FullScreenFooter`. It takes `drag`, `ground` and `onBack`
too, and `titleHidden` for a title that only names the layer.

`SheetFooter` is the bottom row of a `Sheet`, and it stays in view while the body scrolls. Put it
last in the sheet, or last in a form in the sheet. Its parent becomes one column, so fields in a
grid need an element of their own around them. A leading `p` or `span` sits at the left end.

On open, the focus moves to the first field of the overlay, else to its first control. An element
with `data-autofocus="true"` holds the start when the first field is not the right one. An info
button is never the start while another control exists. `startControl(root)` gives that control, for a body
that changes while the overlay stays open. `Popover` is not
modal: a pointer press outside or Escape closes it, and Escape gives the focus back to the trigger.

A part inside a `Dialog` or a `Sheet` can ask before the overlay closes, such as a form with
unsaved changes. `useCloseGuard(guard)` adds a `CloseGuard`, `() => boolean | Promise<boolean>`,
to the nearest `Dialog` or `Sheet`. Escape, the close button, the scrim, `exclusive` and the call of
`useOverlayClose()` run the guards in order, and call `onClose` only when each one answers true. A
promise holds the close until it settles, and a second close request while a guard waits does
nothing. Without a guard the close is at once, as before. In React, `useCloseGuard(null)` adds no
guard. In Solid, the guard stays for the life of its owner. `useOverlayClose()` gives the guarded
close call of the nearest `Dialog` or `Sheet`, such as for a Cancel button, and `undefined` outside
one. A parent that sets `open` to false itself, such as after a save, runs no guard.

`Guarded` wraps a disabled control and gives its `reason` in a tooltip. The wrapper takes the focus
and the tap that a disabled control does not. A null `reason` draws only the control.

`Collapsible` is a button with `aria-expanded` over a region, with an `end` slot for a count.
`ProgressBar` takes `value` (0 to 100), a `label` inside the bar and `warn`. Without a value it is
indeterminate, draws no label, and `name` or `label` names it for assistive technology. `Spinner`
takes `size`: `sm` (16 px), `md` (24 px) or `lg` (40 px). `LoadingPill` and `LivePill` are the pills
of a load under way and of a live count.

### Toasts

`createToastStore()` holds the toasts of `Toaster`. A toast has a `tone` (`neutral`, `info`, `success`,
`warning` or `error`; an `error` or `warning` toast is an `alert`), an optional `key` (a new toast with the same key replaces it) and `persistent` (a
condition: no timer, and the trim to `max` skips it; `clear(key)` removes it). `Toaster` takes
`placement`: `bottom-end` (default), `bottom`, `top` or `top-end`.

| Toast | Timer |
|---|---|
| `tone: 'error'`, no `timeoutMs`, not `persistent` | `errorTimeoutMs` of `createToastStore`, default `ERROR_TOAST_MS` (10 000 ms). `errorTimeoutMs: 0` keeps it until dismissed. |
| `persistent: true` | None. |
| `timeoutMs: 0` | None. |
| Another tone | 5000 ms. |

A toast also takes `detail` (a second line), `action` (one button, `{ label, onClick }`) and `busy`
(a spinner, no timer and no close button). A press on the action removes the toast, unless it is
`persistent`. A press on a toast does not close the dialog or the popover under it.

`store.promise(work, { loading, success, error })` shows one toast that moves through the states of
`work`, and returns `work`. `store.update(id, input)` replaces a toast in place. `Toaster` stops every
timer while the pointer or the focus is on a toast. It calls `store.hold()`, which returns the call
that lets the timers run on.

While an overlay is open (`hasOpenOverlay()`: a `Dialog`, a `Sheet`, a `Popover` or a dialog built
on them), the region of `Toaster` gets the class `lw-toast__region--clear`, which puts it at the top
center of the viewport. The actions of a dialog sit at its bottom, so no toast covers them. When the
last overlay closes, the region returns to its `placement`.

`toastPresets(store, words?)` raises the toasts that every app raises the same way:

| Preset | Toast |
|---|---|
| `saved(message?)` | `success`, 5 s |
| `failed(reason?)` | `error`, 10 s (`errorTimeoutMs` of the store) |
| `rateLimited(retryAfterSeconds?)` | `error`, key `lw.rate-limited`, gone when the wait ends, or after the time of an `error` toast with no wait |
| `offline()`, `online()` | persistent `error`, key `lw.offline` |
| `network()`, `reachable()` | persistent `error`, key `lw.network` |
| `error(err)` | `network` for status 0 or no status, `rateLimited` for 429 (reads `retryAfter`), else `failed` with the message |

`words` replaces the English sentences of `TOAST_WORDS`.

### Plain HTML

`bind(root?, { text?, now? })` of `@launchwrighthq/ui/html` wires each element below `root` that has a
`data-lw`, `data-lw-open` or `data-lw-confirm` attribute. It returns the call that takes the handlers
off. A second `bind` on a bound element adds no handler, and the element stays wired until both calls
are off. The page loads `theme.css` and `kit.css` of its theme.

| Rule | Behavior |
|---|---|
| Kinds | `dialog`, `sheet`, `menu`, `tabs`, `tooltip`, `popover`, `collapsible` and `date-range`. |
| Markup | The classes and the order of the React kit. The binding adds ids, roles and drawn marks. |
| Dialog content | It moves from the `<dialog>` into the kit panel on open and back after the close, with its handlers and typed text. |
| Date range | The input holds `from/to` as ISO instants. Under 640 px the presets are a native select. |
| Toasts | One region and one store per page. `window.lw.toast({ tone, text })` exists while a root is bound. |
| Wrong markup | `bind` throws a `KitMarkupError` and takes off what it wired in that call. |

`tests/guards/html-imports.test.mts` fails when a file of this path loads React, Solid or the kernel.
The guide page [UI Kit](../../docs/site/clients-ui/ui-kit.md#plain-html-pages) shows the markup.

### Stale-bundle reload

`createStaleReload({ key, storage?, navigate?, location?, history?, now? })` is the reload core of
`reloadOnStaleBundle` (`client`) and `createStaleBundleReload` (`console`). The root export and
`@launchwrighthq/ui/react` have it. It reads no browser global at module load.

| Call | Behavior |
|---|---|
| `reload()` | Once per session: sets the `sessionStorage` flag `key` and loads `staleReloadUrl(location, now())` with `navigate` (default `location.replace`). False when the flag is set. |
| `available()` | True while a reload is still possible or under way. |
| `arm({ target?, settledMs?, setTimer?, clearTimer? })` | Removes `b` from the address bar with `history.replaceState`, clears the flag after `settledMs` (default `STALE_SETTLED_MS`, 15 s) unless a reload is under way, and reloads on `vite:preloadError`. It returns the stop call. |
| `staleReloadUrl(location, now)` | `pathname + search + b=<now> + hash`. An earlier `b` goes, and the other query keys stay as they are. |

A storage that throws a `DOMException` (blocked site data) counts as empty. The flag then lives in
memory for one document.

### Tokens

`buildTokens({ seed, variant, contrast })` gives `{ source, light, dark }`. Each mode holds the 49
Material 3 colour roles as hex (`primary`, `on-primary`, `surface-container-high` and more), and
16 status roles. The
variants are `TonalSpot`, `Fidelity`, `Content`, `Vibrant`, `Expressive`, `Neutral`,
`Monochrome`, `Rainbow` and `FruitSalad`. `contrast` runs from 0 (standard) to 1 (highest).
`neutral` is `tinted` (default) or `grey`. `grey` gives the surface, outline and text roles chroma
0 and keeps the accent roles of the variant. An unknown value throws `ui.tokens.invalid`.

The status tones are `success`, `warning`, `danger` and `info` (`STATUS_TONES`). Each tone has
four roles: `<tone>`, `on-<tone>`, `<tone>-container` and `on-<tone>-container`. A tone keeps the
hue and chroma of its base colour in `STATUS_BASES` in every theme, so green always means success.
The tones come from the primary roles of a TonalSpot scheme on the theme's neutral palettes, mode
and contrast level. The contrast check covers the status pairs too.

`buildTokens` runs the WCAG check on the role pairs in `CONTRAST_PAIRS`, in light and in dark. A
text pair below 4.5:1 or a non-text pair below 3:1 throws `LaunchwrightError` `ui.tokens.contrast`.
The error names each pair, its mode and its ratio.

### CSS

`renderCss(tokens, scale)` declares `--lw-color-<role>` for each role. Light applies on `:root` and
under `[data-theme="light"]`. Dark applies under `prefers-color-scheme: dark`, unless `<html>` has
`data-theme="light"`, and always under `[data-theme="dark"]`. It also declares the radii, the
fonts, the shadows, the focus ring and the chart series colours `--lw-data-1` to `--lw-data-8`: the
primary first, then seven hues apart from it. `--lw-shadow-card` is the soft shadow of a card
(`0 1px 3px` at 10 %), and the focus ring is a 1 px primary line in a 4 px halo of the primary at
25 %. The console sidebar has its own variables `--lw-sidebar-<role>` for the roles of
`SIDEBAR_ROLES`, with the dark values of `SIDEBAR_COLORS` in both modes. A theme changes some of them
with `sidebar: { light?, dark? }` of `defineTheme`. The table below lists the variables of motion,
layers, touch and type. A text pair of two hex values below 4.5:1 throws
`ui.tokens.contrast`. `tailwindTheme(tokens)` writes an `@theme inline` block, so
`bg-primary` and `text-on-surface` follow the mode.

| Variables | Default |
|---|---|
| `--lw-motion-fast`, `--lw-motion`, `--lw-motion-slow` | 120, 200 and 320 ms, and 0 under `prefers-reduced-motion` |
| `--lw-ease`, `--lw-ease-out` | The curve of a change in place, and of a part that comes in |
| `--lw-layer-nav`, `--lw-layer-sheet`, `--lw-layer-toast` | 40, 50 and 60 |
| `--lw-hit` | 44 px, the smallest side of a touch target |
| `--lw-inset-top`, `--lw-inset-bottom` | `env(safe-area-inset-*)`, and the bars of the host with a `KitPlatform` |
| `--lw-text-xs`, `-sm`, `-md`, `-lg`, `-xl`, `-display` | 11, 12, 14, 18 and 24 px, and `clamp(28px, 8vw, 40px)` |

`scale` of `defineTheme` changes them (`motion`, `ease`, `layer`, `hit` and `text`). The kit reads
each one with its default as the fallback, so a theme file of an older version keeps its look.

A product with CSS variables of its own maps them with `aliases`, in `defineTheme` or in an optional
`theme.json` at the root of the theme package. `{ "aliases": { "--bg": "--lw-color-surface" } }`
writes `--bg: var(--lw-color-surface)` into `theme.css`. An entry of `theme.json` wins. A name that
the theme does not declare throws `ui.theme.invalid`.

The kit stylesheet has one part per kit module, in `src/services/kit-css/`. Each Solid and React
kit module imports the CSS file of its parts, such as `button.css` for `Button`. A bundler keeps
the CSS import of a module that a page uses and drops the others, because `sideEffects` of the
package names `**/*.css` only. A page that imports `Button` alone ships no `lw-dialog` rule. The
`skeleton` and the `placeholders` modules share the `skeleton` part, which holds the one `lw-shimmer`
keyframes. Each part ends with its `prefers-reduced-motion: reduce` block.

A part file holds its rules in the cascade layer `components.lw-kit` (`KIT_LAYER`), so an unlayered
rule of the product wins over a kit rule at any specificity and in any load order. The console rules
sit in `components.lw-console` (`CONSOLE_LAYER`). Each generated CSS file, `theme.css` included,
starts with `LAYER_ORDER`. Both layers are inside `components`, so with Tailwind 4 they come after
`base` and before `utilities`, whichever file loads first. `layeredCss(layer, css)` writes the
order statement and the layer block.

`css/theme.css` of a theme holds the variables alone. `css/kit.css` holds every part in the kit
layer, for a page with no component import. `KIT_CSS` joins every part, unlayered, for a page that
injects the whole kit as one string.

To add the CSS of a component:

1. Add the component and its class parts to `KIT_PARTS` in `src/services/classes.mts`.
2. Write `src/services/kit-css/<module>.mts` with one `KitCssPart`. `name` is the file name,
   `components` lists the components it owns, and `contexts` lists each other component that a
   rule names. End the rules with the `prefers-reduced-motion: reduce` block when something moves.
3. Import the part in `src/services/kit-css.mts` and add it at the end of `KIT_CSS_PARTS`.
4. Import `../../services/kit-css/<module>.css` in the Solid and in the React module. A module that
   renders components of several parts imports them in the order of `KIT_CSS_PARTS`.
5. Run `pnpm --filter @launchwrighthq/ui kit-css`. It writes each stale CSS file from its part. Never
   edit a CSS file by hand. `kit-css --check` lists the stale files.

`tests/guards/kit-css.test.mts` fails on a stale CSS file and on a missing or misordered import.
`tests/unit/services/kit-css.test.mts` fails on a component that no part or two parts own, and on a
class of an undeclared component.

### Themes

A theme is a package. It exports `defineTheme({ name, seed, variant, contrast?, neutral?, roles?, scale?,
fontImports?, components?, aliases?, mail?, og? })` and `themeProvider(theme)`. `roles` (`RoleOverrides`,
`{ light?, dark? }`) sets some colour roles of a mode to exact `#rrggbb` values over the roles of
the seed, such as a brand `primary`. The contrast check then runs on the result. An unknown role
or a value that is not `#rrggbb` throws `ui.tokens.invalid`, and a pair that fails after the
change throws `ui.tokens.contrast`. Each `fontImports` entry
becomes one `@import` at the top of the theme CSS, so the font of `scale.font` loads. A theme
package lists each imported font package as a dependency. The `mail` and `og` layouts come from the
light roles; the `mail` and `renderer` modules read them. `@launchwrighthq/theme-default`
(`themes/default/`) is the default theme.

## Config keys

| Key | Type | Meaning |
|---|---|---|
| `ui.theme` | string, required | The name of the active theme. A theme provider must register it. |

`uiProvider` binds `THEMES` (the registry) at register and `THEME` (the active theme) at boot. A
missing `ui.theme`, or a name that no theme provider registers, fails boot with `BootError`. The
error names the key `ui.theme`.

## Commands

| Command | Does |
|---|---|
| `lw theme new <name> [--dir DIR] [--seed #rrggbb] [--variant V] [--package NAME]` | Writes a theme package to `themes/<name>`, with its CSS built. |
| `lw theme build [DIR] [--check]` | Writes `css/theme.css` (the variables), `css/kit.css` (every kit rule) and `css/tailwind.css`. `--check` exits 1 while a file differs. |
| `lw theme brand [DIR] --text TEXT --font FILE [--out OUT] [--check]` | An alias: it calls `runThemeBrand` of `@launchwrighthq/brand/build`, which writes `wordmark.svg`, `wordmark-dark.svg`, `mark.svg`, `favicon.ico`, app icons, maskable icons and `og-base.svg`/`.png` to `DIR/brand`. |

`lw theme brand` needs the `brand` module in the project (`lw add brand`). `ui` does not depend on
`brand`, because `brand` takes its colour roles from `ui`, so the alias imports the brand module as
the project resolves it. The brand README describes the files and the check. For the brands of a
project (`brand/<slug>/`), use `lw brand build` and `lw brand check`.

## Drivers

None.

## Example

```ts
import { createApp } from '@launchwrighthq/kernel';
import { THEME, uiProvider } from '@launchwrighthq/ui';
import { defaultThemeProvider } from '@launchwrighthq/theme-default';

const app = createApp({
  providers: [uiProvider, defaultThemeProvider],
  config: { ui: { theme: 'default' } },
});
await app.boot();
const theme = app.get(THEME); // theme.tokens.light.primary, theme.mail, theme.og
```

```tsx
// apps/client/src/main.tsx (Solid)
import '@launchwrighthq/theme-default/theme.css';
import { Button, Dialog } from '@launchwrighthq/ui/solid';
```

## Tests

`pnpm --filter @launchwrighthq/ui test` runs two Vitest projects. `node` renders each kit
component to a string (`solid-js/web` and `react-dom/server`) and checks roles and ARIA
attributes. `dom` runs the keyboard and overlay tests of Dialog, Sheet, Popover, SearchableSelect,
ReasonDialog, ConfirmDialog, AlertDialog, QrCode, Tabs and Menu, the placement tests and the
scroll lock tests, in jsdom. The `lw theme brand`
test uses `fixtures/fonts/NotoSans-Subset.ttf`, a Basic Latin subset of Noto Sans under the
SIL Open Font License (`OFL.txt`).

A new component has its own test files. `tests/support/react/<file>.tsx` and
`tests/support/solid/<file>.tsx` export the same `cases` for the two kits.
`tests/unit/kit/<file>.test.mts` renders them on the server with `serverKits(solidCases, reactCases)`
of `tests/support/server.mts`. `tests/unit/kit/<file>.dom.test.tsx` mounts them in jsdom with
`kitsOf(solidCases, reactCases)` of `tests/support/kits.mts`. `tests/support/layout.mts` fakes the
boxes and the viewport for a placement test.

## Links

- Reference: [ui](../../docs/site/reference/modules/ui.md).
- Guide: [UI Kit](../../docs/site/clients-ui/ui-kit.md).
