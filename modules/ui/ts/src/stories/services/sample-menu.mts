// The menus of the Menu story as plain data: an icon by name, and no callback.
import type { MenuEntryOf, MenuRowOf } from '../../services/menu-entries.mts';

/** The icons that the story knows by name. */
export type SampleIcon = 'pencil' | 'copy' | 'user-plus' | 'undo-2' | 'trash' | 'link';

export type SampleEntry =
  | { kind: 'separator' }
  | { kind: 'group'; label: string }
  | {
      kind?: 'item' | 'check' | 'radio' | 'sub';
      id: string;
      label: string;
      icon?: SampleIcon;
      tone?: 'danger';
      shortcut?: string;
      disabled?: boolean;
      unavailable?: string;
      checked?: boolean;
      items?: SampleEntry[];
    };

const ROW: SampleEntry[] = [
  { id: 'edit', label: 'Edit', icon: 'pencil' },
  { id: 'copy-link', label: 'Copy the link', icon: 'link' },
  { kind: 'separator' },
  { id: 'delete', label: 'Delete', icon: 'trash', tone: 'danger' },
];

const CHECKS: SampleEntry[] = [
  { kind: 'group', label: 'Show in the list' },
  { kind: 'check', id: 'reminders', label: 'Reminders', checked: true },
  { kind: 'check', id: 'payments', label: 'Payments' },
];

const OWNERS: SampleEntry[] = [
  { kind: 'group', label: 'Owner' },
  { kind: 'radio', id: 'dana', label: 'Dana Novak', checked: true },
  { kind: 'radio', id: 'ilya', label: 'Ilya Brandt' },
  { kind: 'separator' },
  { kind: 'radio', id: 'nobody', label: 'Nobody' },
];

const REFUND: SampleEntry = { id: 'refund', label: 'Refund', icon: 'undo-2', unavailable: 'Refund needs the payments.refund permission.' };

/** The menu with each kind of row. */
export const SAMPLE_MENU: SampleEntry[] = [
  { kind: 'group', label: 'Invoice' },
  { id: 'edit', label: 'Edit', icon: 'pencil', shortcut: 'E' },
  { id: 'duplicate', label: 'Duplicate', icon: 'copy', shortcut: 'D' },
  { kind: 'sub', id: 'assign', label: 'Assign to', icon: 'user-plus', items: OWNERS },
  { kind: 'separator' },
  ...CHECKS,
  { kind: 'separator' },
  REFUND,
  { id: 'delete', label: 'Delete', icon: 'trash', tone: 'danger' },
];

const PLAIN: SampleEntry[] = [
  { id: 'edit', label: 'Edit' },
  { id: 'duplicate', label: 'Duplicate' },
  { id: 'archive', label: 'Archive', disabled: true },
  { id: 'delete', label: 'Delete' },
];

export const SAMPLE_MENU_PRESETS: Record<string, Record<string, unknown>> = {
  plain: { items: PLAIN },
  'icons and danger': { items: ROW, align: 'end' },
  'check items': { items: CHECKS },
  'radio items': { items: OWNERS },
  unavailable: { items: [ROW[0], REFUND] },
  'one item': { items: [{ id: 'edit', label: 'Edit' }] },
  'all disabled': { items: PLAIN.map((entry) => ({ ...entry, disabled: true })) },
};

/** Whether each check and radio row is on, by id. */
export type SampleMarks = Readonly<Record<string, boolean>>;

/** The marks of `entries` before the first choice, sub-menus included. */
export function sampleMarks(entries: readonly SampleEntry[]): SampleMarks {
  const marks: Record<string, boolean> = {};
  for (const entry of entries) {
    if (entry.kind === 'check' || entry.kind === 'radio') marks[entry.id] = entry.checked === true;
    if (entry.kind === 'sub') Object.assign(marks, sampleMarks(entry.items ?? []));
  }
  return marks;
}

export interface SampleMenuOptions<N> {
  icon: (name: SampleIcon) => N;
  marks: SampleMarks;
  setMarks: (marks: SampleMarks) => void;
  onSelect: (id: string) => void;
}

/** The entries as the Menu takes them. A choice calls `onSelect` with the id and moves the marks. */
export function menuOfSample<N>(entries: readonly SampleEntry[], options: SampleMenuOptions<N | string>): Array<MenuEntryOf<N | string>> {
  const { icon, marks, setMarks, onSelect } = options;
  const radios = entries.flatMap((entry) => (entry.kind === 'radio' ? [entry.id] : []));
  return entries.map((entry): MenuEntryOf<N | string> => {
    if (entry.kind === 'separator' || entry.kind === 'group') return entry;
    const { id, label, tone, shortcut, disabled, unavailable } = entry;
    const row = { id, label, tone, shortcut, disabled, unavailable, icon: entry.icon === undefined ? undefined : icon(entry.icon) } satisfies Partial<MenuRowOf<N | string>>;
    const checked = marks[id] === true;
    const choose = (next: SampleMarks): void => {
      setMarks({ ...marks, ...next });
      onSelect(id);
    };
    switch (entry.kind) {
      case 'check':
        return { ...row, kind: 'check', checked, onChange: (on) => choose({ [id]: on }) };
      case 'radio':
        return { ...row, kind: 'radio', checked, onSelect: () => choose(Object.fromEntries(radios.map((radio) => [radio, radio === id]))) };
      case 'sub':
        return { ...row, kind: 'sub', items: menuOfSample(entry.items ?? [], options) };
      default:
        return { ...row, onSelect: () => onSelect(id) };
    }
  });
}
