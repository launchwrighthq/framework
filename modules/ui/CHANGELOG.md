# Changelog of `ui`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Features
- add the client kit, the host platform and the HTML binding (7539eb3)

### Fixes
- give a project's CSS modules their class names (0a0e554)
- leave the sample controls of a story out of its code and props table (e05c991)

## 0.40.0 (2026-12-22)

### Features
- add Calendar, DateInput and DateRangeFilter and move the theme and QR code to subpaths (9c40282)
- rebuild the overlays, inputs, selects, feedback and content components of both kits (f94359d)
- add Count, the sheet sizes and the sheet action row (e05ccd5)
- ship the CSS of a kit part with its component and add the chart series colours (bbf27ea)

### Fixes
- allow the type reference of the kit CSS imports in lint (4dabc64)
- clip the card loading bar to the card shape (279d25b)

## 0.39.0 (2026-12-20)

### Features
- a close guard for a dirty form in a dialog or sheet, and an error on Select (b838611)

## 0.38.0 (2026-12-19)

### Features
- kit buttons react to hover and press, and a tab row scrolls on one line (c975a40)

### Fixes
- menu and popover panels in the top layer, and a sign for hidden tabs (268f3a0)

## 0.37.0 (2026-12-18)

### Features
- red accent theme, measured console sizes and lucide icons in both kits (2e819d4)

## 0.36.0 (2026-12-17)

### Features
- add stories for every kit component in Solid and React (074ed79)

### Fixes
- wrap stepper steps in a narrow card and report the Kit frame height for one story (251cef5)
- style the menu trigger and let overflow text shrink inside its tooltip (1111599)

## 0.28.1 (2026-12-14)

### Fixes
- close a menu with Escape when no item has the focus, keep stat card text on one line (e8b3c6e)

## 0.28.0 (2026-12-13)

### Features
- add one loading placeholder per content shape (bd413d4)
- add SectionHead and draw the Card head with it (17f1472)

## 0.18.0 (2026-12-06)

### Features
- end an error toast after ten seconds and clear an open overlay (84598a6)

## 0.17.0 (2026-12-04)

### Features
- share the kit state machines, load raster fonts once, align Python db timeouts, and enqueue campaign jobs in bulk

### Fixes
- read the browser time without the kernel clock in the facts hooks
- keep the label of a fixed-height kit control on one line

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
