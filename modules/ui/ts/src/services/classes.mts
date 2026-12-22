// The shared class list of the Solid and the React kit. Both kits call kitClass(), so one
// component gets the same classes in both, and one stylesheet (kitCss) styles both.

/** Each component of the kits and its parts. Part `root` is the outer element. */
export const KIT_PARTS = {
  button: ['root'],
  input: ['root', 'label', 'field', 'hint', 'error'],
  select: ['root', 'label', 'control', 'field', 'chevron', 'error'],
  checkbox: ['root', 'box', 'label'],
  toggle: ['root', 'track', 'thumb', 'label'],
  dialog: ['backdrop', 'root', 'title', 'description', 'body'],
  toast: ['region', 'root', 'message', 'close'],
  tooltip: ['root', 'bubble'],
  tabs: ['root', 'list', 'tab', 'panel', 'scroll'],
  menu: ['root', 'trigger', 'list', 'item'],
  badge: ['root'],
  avatar: ['root', 'image', 'initials'],
  skeleton: ['root'],
  card: ['root', 'header', 'title', 'description', 'actions', 'body', 'progress'],
  'section-head': ['root', 'layout', 'line', 'title', 'status', 'description', 'actions'],
  sheet: ['backdrop', 'root', 'header', 'title', 'description', 'close', 'body'],
  popover: ['root', 'trigger', 'panel'],
  textarea: ['root', 'label', 'field', 'hint', 'error'],
  field: ['root', 'label', 'hint', 'error'],
  combobox: ['root', 'label', 'field', 'list', 'option', 'empty'],
  'multi-select': ['root', 'trigger', 'list', 'option'],
  'toggle-group': ['root', 'item'],
  'radio-group': ['root', 'legend', 'item', 'input', 'label'],
  'code-input': ['root', 'label', 'field'],
  'copy-button': ['root'],
  reason: ['root', 'actions'],
  confirm: ['root', 'actions'],
  qr: ['root'],
  'info-tooltip': ['root'],
  'overflow-text': ['root'],
  'page-header': ['root', 'titles', 'title', 'description', 'actions'],
  'empty-state': ['root', 'icon', 'title', 'description', 'actions'],
  timeline: ['root', 'item', 'marker', 'time', 'title', 'body'],
  'stat-card': ['root', 'label', 'corner', 'icon', 'value', 'hint'],
  'status-badge': ['root', 'dot'],
  alert: ['root', 'icon', 'title', 'body', 'action'],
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
  stepper: ['root', 'step', 'index', 'label'],
  calendar: ['root', 'month', 'head', 'title', 'turn', 'grid', 'weekday', 'cell', 'day'],
  'date-input': ['root', 'label', 'control', 'field', 'picker', 'open', 'icon', 'name', 'time', 'part', 'zone', 'hint', 'error'],
  'date-range-filter': ['root', 'trigger', 'value', 'name', 'zone', 'panel', 'presets', 'preset', 'days', 'ends', 'end', 'count', 'error', 'foot', 'note', 'actions', 'sheet'],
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

/** The initials of a name for an avatar: the first letter of the first two words, upper case. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => w !== '');
  return words
    .slice(0, 2)
    .map((w) => Array.from(w)[0]?.toUpperCase() ?? '')
    .join('');
}
