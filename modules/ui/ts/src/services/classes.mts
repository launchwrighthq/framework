// The shared class list of the Solid and the React kit. Both kits call kitClass(), so one
// component gets the same classes in both, and one stylesheet (kitCss) styles both.

/** Each component of the kits and its parts. Part `root` is the outer element. */
export const KIT_PARTS = {
  button: ['root', 'spinner'],
  input: ['root', 'label', 'control', 'prefix', 'icon', 'field', 'clear', 'end', 'suffix', 'hint', 'error'],
  select: ['root', 'label', 'control', 'field', 'chevron', 'error'],
  'option-list': ['panel', 'root', 'section', 'heading', 'option', 'box', 'icon', 'text', 'label', 'note', 'count', 'check'],
  checkbox: ['root', 'box', 'label'],
  toggle: ['root', 'track', 'thumb', 'label'],
  dialog: ['backdrop', 'root', 'header', 'title', 'description', 'close', 'body', 'subheader', 'content', 'footer'],
  toast: ['region', 'root', 'icon', 'text', 'message', 'detail', 'action', 'close'],
  tooltip: ['root', 'bubble'],
  tabs: ['root', 'list', 'tab', 'panel', 'scroll'],
  menu: ['root', 'area', 'trigger', 'list', 'item', 'icon', 'mark', 'dot', 'label', 'shortcut', 'chevron', 'separator', 'group', 'group-label'],
  badge: ['root', 'text'],
  count: ['root', 'label'],
  avatar: ['root', 'image', 'initials'],
  skeleton: ['root'],
  card: ['root', 'header', 'title', 'description', 'actions', 'body', 'progress'],
  'section-head': ['root', 'layout', 'line', 'title', 'status', 'description', 'actions'],
  sheet: ['backdrop', 'root', 'ground', 'header', 'back', 'title', 'description', 'close', 'body', 'subheader', 'content', 'footer'],
  'full-screen': ['backdrop', 'root', 'ground', 'header', 'back', 'title', 'description', 'close', 'body', 'subheader', 'content', 'footer'],
  'back-button': ['root'],
  popover: ['root', 'trigger', 'panel'],
  textarea: ['root', 'label', 'field', 'hint', 'error'],
  field: ['root', 'head', 'label', 'aside', 'foot', 'message', 'hint', 'error', 'count'],
  combobox: ['root', 'label', 'control', 'field', 'chevron', 'chips', 'chip', 'chip-label', 'remove', 'fold', 'clear', 'search', 'search-field', 'spinner', 'list', 'option', 'empty', 'more', 'foot', 'foot-clear'],
  'multi-select': ['root', 'trigger', 'list', 'option'],
  'toggle-group': ['root', 'item', 'select'],
  'radio-group': ['root', 'legend', 'item', 'input', 'label', 'hint', 'error'],
  'code-input': ['root', 'label', 'field'],
  'copy-button': ['root'],
  reason: ['root', 'actions'],
  confirm: ['root', 'list', 'row', 'name', 'item', 'actions'],
  qr: ['root'],
  'info-tooltip': ['root'],
  'overflow-text': ['root'],
  'page-header': ['root', 'progress', 'titles', 'heading', 'title', 'description', 'actions'],
  'empty-state': ['root', 'icon', 'code', 'title', 'description', 'actions'],
  timeline: ['root', 'day', 'day-label', 'list', 'item', 'marker', 'row', 'time', 'title', 'open', 'badge', 'aside', 'body'],
  'stat-card': ['root', 'head', 'label', 'corner', 'icon', 'value', 'hint', 'secondary', 'chart'],
  'status-badge': ['root', 'dot'],
  alert: ['root', 'icon', 'text', 'title', 'body', 'action'],
  'relative-time': ['root'],
  'code-panel': ['root', 'header', 'label', 'code'],
  'table-skeleton': ['root', 'row', 'cell', 'bar'],
  'list-skeleton': ['root', 'row', 'label', 'value', 'track'],
  'chart-skeleton': ['root', 'plot', 'grid', 'line', 'tick', 'marks', 'ghost', 'ticks', 'legend', 'chip', 'swatch'],
  'map-skeleton': ['root', 'svg', 'land'],
  'block-skeleton': ['root', 'block'],
  spinner: ['root'],
  breadcrumb: ['root', 'list', 'item', 'separator', 'current'],
  pager: ['root', 'item', 'gap'],
  stepper: ['root', 'step', 'pick', 'index', 'label', 'note'],
  guarded: ['root'],
  collapsible: ['root', 'trigger', 'chevron', 'title', 'end', 'panel', 'body'],
  'progress-bar': ['root', 'fill', 'label'],
  'loading-pill': ['root'],
  'live-dot': ['root'],
  'live-pill': ['root'],
  'number-field': ['root', 'control', 'box', 'step', 'field', 'suffix'],
  'form-section': ['root', 'head', 'title', 'action', 'body'],
  'tag-chip': ['root', 'label', 'pick', 'remove', 'add'],
  'detail-list': ['root', 'row', 'label', 'value'],
  'detail-head': ['root', 'titles', 'title', 'beside', 'action', 'facts', 'fact', 'value'],
  'list-group': ['root', 'item', 'start', 'end'],
  separator: ['root'],
  'count-up': ['root'],
  'phone-frame': ['root', 'stage', 'device', 'screen', 'island', 'home'],
  'desktop-frame': ['root', 'bar', 'dot', 'stage', 'screen'],
  'device-toggle': ['root', 'item'],
  calendar: ['root', 'month', 'head', 'title', 'turn', 'grid', 'weekday', 'cell', 'day'],
  'date-input': ['root', 'label', 'control', 'field', 'picker', 'open', 'icon', 'name', 'time', 'part', 'zone', 'hint', 'error'],
  'date-range-filter': ['root', 'trigger', 'value', 'name', 'zone', 'panel', 'presets', 'preset', 'days', 'ends', 'end', 'count', 'error', 'foot', 'note', 'actions', 'sheet'],
  chip: ['root', 'icon', 'label', 'end'],
  'choice-tile': ['root', 'row', 'icon', 'label'],
  'option-row': ['root', 'list', 'input', 'lead', 'label', 'value', 'mark', 'control'],
  slider: ['root', 'head', 'label', 'value', 'track', 'fill', 'field', 'scale'],
  'picker-field': ['root', 'icon', 'value', 'chevron'],
  'app-loader': ['root', 'mark', 'ring', 'label'],
  countdown: ['root', 'box', 'figure', 'unit', 'mark', 'dot', 'day', 'colon'],
  'check-mark': ['root'],
  'fit-text': ['root'],
  divider: ['root', 'label'],
  'list-row': ['root', 'main', 'lead', 'copy', 'title', 'description', 'end', 'chevron', 'action'],
  accordion: ['root', 'item', 'heading', 'trigger', 'title', 'end', 'chevron', 'panel', 'body'],
  'bottom-nav': ['root', 'bar', 'item', 'icon', 'badge', 'label', 'hint'],
  'top-bar': ['root', 'row', 'start', 'title', 'end', 'below'],
  'page-indicator': ['root', 'item', 'mark', 'fill'],
  'scroll-row': ['root', 'head', 'title', 'pager', 'page', 'track'],
  'scroll-to-top': ['root'],
  carousel: ['root', 'stage', 'track', 'slide', 'arrow', 'controls', 'play'],
  image: ['root', 'art', 'wash', 'fallback'],
  'content-swap': ['root', 'content', 'placeholder'],
} as const;

export type ComponentName = keyof typeof KIT_PARTS;
export type PartOf<C extends ComponentName> = (typeof KIT_PARTS)[C][number];
export const COMPONENTS = Object.keys(KIT_PARTS) as ComponentName[];

/** Extra classes per component part, from a theme. They come after the kit classes. */
export type ComponentOverrides = { [C in ComponentName]?: Partial<Record<PartOf<C>, string>> };

/**
 * The classes of one component part: `lw-<component>` for the root, `lw-<component>__<part>` for
 * another part, one `<base>--<modifier>` per truthy modifier, then the theme's override classes.
 */
export function kitClass<C extends ComponentName>(
  overrides: ComponentOverrides | undefined,
  component: C,
  part: PartOf<C>,
  ...modifiers: Array<string | false | null | undefined>
): string {
  const base = part === 'root' ? `lw-${component}` : `lw-${component}__${part}`;
  const list = [base];
  for (const modifier of modifiers) if (modifier) list.push(`${base}--${modifier}`);
  const extra = (overrides?.[component] as Partial<Record<string, string>> | undefined)?.[part];
  if (extra) list.push(extra);
  return list.join(' ');
}

/**
 * The look of a product on a kit component. `skin="gold"` on a `Button` adds the class
 * `lw-button--gold`, which the CSS of the product styles. A component gives its skin to `kitClass`
 * as the last modifier.
 */
export interface SkinProps {
  /** A name in lower case, digits and `-`, such as `gold`. */
  skin?: string | undefined;
}

/** The initials of a name for an avatar: the first letter of the first two words, upper case. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => w !== '');
  return words
    .slice(0, 2)
    .map((w) => Array.from(w)[0]?.toUpperCase() ?? '')
    .join('');
}
