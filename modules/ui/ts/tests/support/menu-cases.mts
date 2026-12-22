// The menu that the Solid and the React fixtures share: each kind of row.
import type { MenuEntryOf } from '../../src/services/menu-entries.mts';
import { log } from './cases.mts';

export interface MenuMarks {
  reminders: boolean;
  owner: string;
}

export const REASON = 'Refund needs a permission.';

export function fullMenu(marks: MenuMarks, set: (marks: MenuMarks) => void): Array<MenuEntryOf<string>> {
  const owner = (id: string, label: string): MenuEntryOf<string> => ({
    kind: 'radio',
    id,
    label,
    checked: marks.owner === id,
    onSelect: () => {
      log.push(id);
      set({ ...marks, owner: id });
    },
  });
  return [
    { kind: 'group', label: 'Invoice' },
    { id: 'edit', label: 'Edit', icon: 'i', shortcut: 'E', onSelect: () => log.push('edit') },
    { kind: 'sub', id: 'assign', label: 'Assign to', items: [{ kind: 'group', label: 'Owner' }, owner('dana', 'Dana'), owner('ilya', 'Ilya')] },
    { kind: 'separator' },
    {
      kind: 'check',
      id: 'reminders',
      label: 'Reminders',
      checked: marks.reminders,
      onChange: (reminders) => {
        log.push(`reminders ${reminders}`);
        set({ ...marks, reminders });
      },
    },
    { id: 'refund', label: 'Refund', unavailable: REASON, onSelect: () => log.push('refund') },
    { id: 'delete', label: 'Delete', tone: 'danger', onSelect: () => log.push('delete') },
  ];
}
