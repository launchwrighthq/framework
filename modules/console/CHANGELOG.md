# Changelog of `console`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Features
- give every visual console part a story in the Kit Lab (18b7cb6)
- add grid filters, custom date ranges and the dashboard board (55a92b3)
- mark answer fields and drop them for a caller without the right (789039f)

### Fixes
- keep a grid loading until its first answer (e9b86c4)
- read a grid again on a new query and align forms, chart marks and time cells (66c6b0e)
- align the text of a number cell with its header (53b7f25)
- say when the recent changes widget has no entry (2ee6b2c)

## 0.40.0 (2026-12-22)

### Features
- add the Userbots page (7fa2099)
- load each page by route and the charts from a subpath (dee22b0)
- split the CSS by component and take the sidebar colours from the theme (d1c4f49)
- open each create flow in a drawer and count in the page title (67605b7)
- draw the charts with recharts and center the loading screen (fa082b1)

### Fixes
- require a global role to save a value of a whole environment (bd98f93)

### Other changes
- move the chart and screen CSS into files of their own (8b5219b)

## 0.39.0 (2026-12-20)

### Features
- form dialogs guard their close, write sentences from the call, file answers, and date cells in the viewer's zone (f1b2299)

## 0.38.0 (2026-12-19)

### Features
- sidebar sub-items, a realtime map page, a brand logo and whole focus rings (7f0c213)

### Fixes
- allow the React imports of the new console screens, and regenerate the tabs pages (120f13f)

## 0.37.0 (2026-12-18)

### Features
- example routes visit the section tab pages (0f655fe)
- stat strips with the change against the prior period (91a8f5c)
- console pages on the grouped navigation and the shared page parts (54ea19a)
- lucide nav icons, grouped navigation and shared page parts (977363e)

### Fixes
- list the orders and entitlements pages in the console manifest (bd47ddd)
- allow the peer imports of the new console parts, rebuild the theme CSS, and expect the top entry heading (86d4282)
- grey page tabs, a full-row JSON editor, one label per crumb, and the select arrow (031ec5d)
- empty grids show their icon, sentence and next step in the grid (494dbd3)
- styles for the new page parts, empty grid icons, and early preference saves (be7a31e)

## 0.36.0 (2026-12-17)

### Features
- add the console example adapter, the demo mode and the UI elements pages (153059c)

## 0.32.0 (2026-12-15)

### Other changes
- move the world map into the console kit and draw the audience map with it (dbd22e7)

## 0.31.0 (2026-12-14)

### Features
- bring a signed-out person back to the page they opened after the magic link (d96ca55)

## 0.28.1 (2026-12-14)

### Features
- add twin routes, console kinds per bundle and the enter page (f82de49)

### Fixes
- show the row menu outside the clipped cell and match the boards (4596ed5)
- put Edit layout on the title line and scroll the rail above the footer (806367d)

### Other changes
- draw the notification rates with DataGrid and catch any hand-written table (5d41729)

## 0.28.0 (2026-12-13)

### Features
- draw kit placeholders and keep old data dimmed on a refetch (13e8ea3)
- one DataGrid, section heads, widget frame and the finished sidebar (18457bb)

### Fixes
- write the reason and the client address into settings audit rows (2101b5d)

### Other changes
- move the last hand-made loaders to kit placeholders (2b5d824)
- move the last raw tables to DataGrid (d606b95)

## 0.27.0 (2026-12-13)

### Features
- add the referrals pages to the route table and catalogue (ad1345c)

## 0.26.0 (2026-12-13)

### Features
- name the settings audit actions in console.settings.auditActions (78e11f8)

## 0.18.0 (2026-12-06)

### Features
- add form actions and a busy state per key (5c483d1)

## 0.17.0 (2026-12-04)

### Features
- finish the default console look

### Fixes
- list the screen frame among the console files that import react

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
