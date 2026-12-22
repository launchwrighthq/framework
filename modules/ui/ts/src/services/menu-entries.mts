// The entries of a menu, for both kits. `N` is the node type of the kit: ReactNode or JSX.Element.

export interface MenuRowBase<N> {
  id: string;
  label: N;
  /** A 16 px glyph before the label. */
  icon?: N | undefined;
  /** `danger` marks an action that destroys something. */
  tone?: 'danger' | undefined;
  /** The key hint at the end of the row, such as `E`. The menu shows it and does not listen for it. */
  shortcut?: string | undefined;
  /** Skips the row: it takes no focus and does nothing. */
  disabled?: boolean | undefined;
  /** Why the row is off. The row keeps the focus, shows the reason in a tooltip and does nothing. */
  unavailable?: string | undefined;
}

/** An action. Choosing it closes the menu. */
export interface MenuItemOf<N> extends MenuRowBase<N> {
  kind?: 'item' | undefined;
  onSelect: () => void;
}

/** An option that is on or off. A click and Space keep the menu open, and Enter closes it. */
export interface MenuCheckOf<N> extends MenuRowBase<N> {
  kind: 'check';
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/** One choice of several. The parent keeps one of them checked. Space keeps the menu open. */
export interface MenuRadioOf<N> extends MenuRowBase<N> {
  kind: 'radio';
  checked: boolean;
  onSelect: () => void;
}

/** A row that opens another menu beside it. */
export interface MenuSubOf<N> extends MenuRowBase<N> {
  kind: 'sub';
  items: ReadonlyArray<MenuEntryOf<N>>;
}

/** A label over the rows after it, up to the next group or separator. */
export interface MenuGroupOf<N> {
  kind: 'group';
  label: N;
}

/** A line between two parts of the menu. */
export interface MenuSeparator {
  kind: 'separator';
}

export type MenuRowOf<N> = MenuItemOf<N> | MenuCheckOf<N> | MenuRadioOf<N> | MenuSubOf<N>;
export type MenuEntryOf<N> = MenuRowOf<N> | MenuGroupOf<N> | MenuSeparator;

/** A row and its index in the entries of its level. */
export interface MenuPlacedRow<N> {
  entry: MenuRowOf<N>;
  index: number;
}

/** What a menu draws, in order: a separator, a row, or a group of rows under a label. */
export type MenuBlock<N> =
  | { kind: 'separator'; index: number }
  | { kind: 'row'; index: number; row: MenuPlacedRow<N> }
  | { kind: 'group'; index: number; label: N; rows: Array<MenuPlacedRow<N>> };

export function menuBlocks<N>(entries: ReadonlyArray<MenuEntryOf<N>>): Array<MenuBlock<N>> {
  const blocks: Array<MenuBlock<N>> = [];
  let group: Array<MenuPlacedRow<N>> | null = null;
  for (const [index, entry] of entries.entries()) {
    if (entry.kind === 'separator') {
      group = null;
      blocks.push({ kind: 'separator', index });
    } else if (entry.kind === 'group') {
      group = [];
      blocks.push({ kind: 'group', index, label: entry.label, rows: group });
    } else if (group !== null) group.push({ entry, index });
    else blocks.push({ kind: 'row', index, row: { entry, index } });
  }
  return blocks;
}

const ROLES = { item: 'menuitem', sub: 'menuitem', check: 'menuitemcheckbox', radio: 'menuitemradio' } as const;

export function menuRole(entry: MenuRowOf<unknown>): (typeof ROLES)[keyof typeof ROLES] {
  return ROLES[entry.kind ?? 'item'];
}

/** The state of the mark of a check or radio row. Undefined for a row with no mark. */
export function menuChecked(entry: MenuRowOf<unknown>): boolean | undefined {
  return entry.kind === 'check' || entry.kind === 'radio' ? entry.checked : undefined;
}
