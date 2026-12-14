/** @jsxImportSource react */
// The board of the partner Overview: the saved layout of the person (preference
// `partner.dashboard`), else the default layout. Add opens a drawer with search, a removal shows
// Undo, the grip drags a widget onto another, the corner button resizes, and Reset goes back to the
// default. The operator sees the default layout, read only.
import { type ConsoleRange, usePreference, type WidgetFilter, WidgetFrame, type WidgetProps, widgetChoice } from '@launchwrighthq/console/react';
import { Alert, Button, Input, Select, Sheet } from '@launchwrighthq/ui/react';
import { type ReactNode, useContext, useState } from 'react';
import { useCampaignOptions } from './campaign-widgets.tsx';
import { useLinks } from './grid-filters.tsx';
import { BOARD_MAX, DEFAULT_LAYOUT, PARTNER_WIDGETS, type PartnerWidget, PartnerWidgetsContext, type WidgetSize, withLinkFilter } from './overview-catalogue.tsx';
import { usePartnerScope } from './scope.tsx';

export const LAYOUT_KEY = 'partner.dashboard';

/** One widget on the board: its key, its widget id, its width and its choice. */
export interface BoardItem {
  key: string;
  id: string;
  size: WidgetSize;
  range?: ConsoleRange;
  filters?: Record<string, string>;
}

export interface BoardLayout {
  items: BoardItem[];
}

export function isBoardLayout(value: unknown): value is BoardLayout {
  const items = (value as { items?: unknown } | null)?.items;
  return Array.isArray(items) && items.every((i) => typeof i === 'object' && i !== null && typeof (i as BoardItem).key === 'string' && typeof (i as BoardItem).id === 'string');
}

const SIZES: readonly WidgetSize[] = [1, 2, 3, 4];

/** The widgets that the viewer may see: every leaf held and the switch on. */
function useAvailable(): PartnerWidget[] {
  const scope = usePartnerScope();
  const product = useContext(PartnerWidgetsContext);
  const options: WidgetFilter['options'] = useLinks().map((l) => ({ value: l.id, label: `${l.name} (c${l.code})` }));
  const campaigns = useCampaignOptions();
  const byId = new Map<string, PartnerWidget>();
  for (const w of [...PARTNER_WIDGETS, ...product]) {
    if (w.leaves.every(scope.canRead) && (w.feature === undefined || scope.hasFeature(w.feature))) byId.set(w.def.id, withLinkFilter(w, options, campaigns));
  }
  return [...byId.values()];
}

const defaults = (available: readonly PartnerWidget[]): BoardItem[] =>
  DEFAULT_LAYOUT.flatMap((id) => {
    const w = available.find((a) => a.def.id === id);
    return w === undefined ? [] : [{ key: id, id, size: w.size }];
  });

/** A key that no item of the board holds. */
const freshKey = (id: string, items: readonly BoardItem[]): string => {
  let n = 2;
  while (items.some((i) => i.key === `${id}:${n}`)) n += 1;
  return items.some((i) => i.key === id) ? `${id}:${n}` : id;
};

interface DrawerProps {
  available: readonly PartnerWidget[];
  items: readonly BoardItem[];
  onAdd: (w: PartnerWidget, filters?: Record<string, string>) => void;
  onClose: () => void;
}

/** One widget of the drawer. A widget that picks first holds Add until its first filter has a value. */
function DrawerItem({ w, placed, full, onAdd }: { w: PartnerWidget; placed: boolean; full: boolean; onAdd: DrawerProps['onAdd'] }): ReactNode {
  const filter = w.pickFirst === true ? w.def.filters?.[0] : undefined;
  const [pick, setPick] = useState('');
  return (
    <li>
      <span>
        <strong>{w.def.title}</strong>
        {w.def.hint !== undefined ? <small>{w.def.hint}</small> : null}
        {filter !== undefined && !placed ? <Select label={filter.label} options={[...filter.options]} value={pick} onChange={(e) => setPick(e.currentTarget.value)} /> : null}
      </span>
      <Button
        variant="secondary"
        size="sm"
        disabled={full || placed || (filter !== undefined && pick === '')}
        aria-label={`Add ${w.def.title}`}
        onClick={() => onAdd(w, filter === undefined ? undefined : { [filter.key]: pick })}
      >
        {placed ? 'On the board' : 'Add'}
      </Button>
    </li>
  );
}

/** The drawer of Add widget: a search over the widgets the viewer may add. */
function AddDrawer({ available, items, onAdd, onClose }: DrawerProps): ReactNode {
  const [q, setQ] = useState('');
  const full = items.length >= BOARD_MAX;
  const text = q.trim().toLowerCase();
  const shown = available.filter((w) => text === '' || `${w.def.title} ${w.def.hint ?? ''}`.toLowerCase().includes(text));
  return (
    <Sheet open onClose={onClose} title="Add widget" description={full ? `The board holds ${BOARD_MAX} widgets at most.` : 'Each widget keeps its own range.'}>
      <Input label="Search widgets" type="search" value={q} onChange={(e) => setQ(e.currentTarget.value)} />
      <ul className="lw-partners-drawer-list" aria-label="Widgets">
        {shown.map((w) => (
          <DrawerItem key={w.def.id} w={w} placed={w.repeatable !== true && items.some((i) => i.id === w.def.id)} full={full} onAdd={onAdd} />
        ))}
      </ul>
    </Sheet>
  );
}

interface CellProps {
  item: BoardItem;
  widget: PartnerWidget;
  readOnly: boolean;
  editing: boolean;
  onChange: (item: BoardItem) => void;
  onRemove: () => void;
  onDrop: (fromKey: string) => void;
}

function BoardCell({ item, widget, readOnly, editing, onChange, onRemove, onDrop }: CellProps): ReactNode {
  const choice = widgetChoice(widget.def, item);
  const change = (next: WidgetProps): void => onChange({ ...item, ...(next.range === null ? {} : { range: next.range }), filters: { ...next.filters } });
  const next = SIZES[(SIZES.indexOf(item.size) + 1) % SIZES.length] ?? 1;
  return (
    <div className={`lw-partners-cell lw-partners-size-${item.size}`} data-widget={item.key}>
      <WidgetFrame widget={{ ...widget.def, id: item.key }} choice={choice} onChange={change} onHide={readOnly ? () => undefined : onRemove} editing={editing} onDropWidget={onDrop} />
      {editing ? (
        <button type="button" className="lw-partners-resize" aria-label={`Resize ${widget.def.title}: ${item.size} of 4 columns`} onClick={() => onChange({ ...item, size: next })}>
          ◢
        </button>
      ) : null}
    </div>
  );
}

/** The layout state of the board: the items, the last removal for Undo, and the writes. */
function useBoard(available: readonly PartnerWidget[], readOnly: boolean) {
  const pref = usePreference<BoardLayout>(LAYOUT_KEY, isBoardLayout);
  const [removed, setRemoved] = useState<{ item: BoardItem; at: number } | null>(null);
  const known = new Set(available.map((w) => w.def.id));
  const saved = readOnly ? null : pref.value;
  const items = (saved?.items ?? defaults(available)).filter((i) => known.has(i.id));
  const save = (next: BoardItem[]): void => {
    setRemoved(null);
    pref.save({ items: next });
  };
  return {
    items,
    ready: readOnly || pref.ready,
    removed,
    change: (item: BoardItem) => save(items.map((i) => (i.key === item.key ? item : i))),
    add: (w: PartnerWidget, filters?: Record<string, string>) => save([...items, { key: freshKey(w.def.id, items), id: w.def.id, size: w.size, ...(filters === undefined ? {} : { filters }) }].slice(0, BOARD_MAX)),
    remove(key: string) {
      const at = items.findIndex((i) => i.key === key);
      const item = items[at];
      if (item === undefined) return;
      pref.save({ items: items.filter((i) => i.key !== key) });
      setRemoved({ item, at });
    },
    undo() {
      if (removed === null) return;
      const next = [...items];
      next.splice(removed.at, 0, removed.item);
      save(next);
    },
    move(from: string, to: string) {
      const moving = items.find((i) => i.key === from);
      if (moving === undefined || from === to) return;
      const rest = items.filter((i) => i.key !== from);
      const at = rest.findIndex((i) => i.key === to);
      rest.splice(items.findIndex((i) => i.key === from) < items.findIndex((i) => i.key === to) ? at + 1 : at, 0, moving);
      save(rest);
    },
    reset: () => {
      setRemoved(null);
      pref.save(null);
    },
  };
}

export interface BoardProps {
  /** The controls before the board buttons, such as the bot filter. */
  lead?: ReactNode;
  readOnly?: boolean;
}

export function PartnerBoard({ lead, readOnly = false }: BoardProps): ReactNode {
  const available = useAvailable();
  const board = useBoard(available, readOnly);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const byId = new Map(available.map((w) => [w.def.id, w]));
  return (
    <div className="lw-partners-board" data-read-only={readOnly ? 'true' : undefined}>
      <div className="lw-partners-board-bar">
        {lead}
        {readOnly ? null : (
          <>
            <Button variant="ghost" size="sm" aria-pressed={editing} onClick={() => setEditing(!editing)}>
              {editing ? 'Done' : 'Edit layout'}
            </Button>
            <Button variant="ghost" size="sm" onClick={board.reset}>
              Reset to default layout
            </Button>
            <Button size="sm" onClick={() => setAdding(true)} disabled={board.items.length >= BOARD_MAX}>
              Add widget
            </Button>
          </>
        )}
      </div>
      {board.removed !== null ? (
        <Alert tone="info" action={<Button variant="secondary" size="sm" onClick={board.undo}>Undo</Button>}>
          {byId.get(board.removed.item.id)?.def.title ?? 'The widget'} is removed.
        </Alert>
      ) : null}
      {board.ready ? (
        <div className="lw-partners-board-grid">
          {board.items.map((item) => {
            const w = byId.get(item.id);
            return w === undefined ? null : (
              <BoardCell key={item.key} item={item} widget={w} readOnly={readOnly} editing={editing && !readOnly} onChange={board.change} onRemove={() => board.remove(item.key)} onDrop={(from) => board.move(from, item.key)} />
            );
          })}
        </div>
      ) : null}
      {adding ? (
        <AddDrawer
          available={available}
          items={board.items}
          onClose={() => setAdding(false)}
          onAdd={(w, filters) => {
            board.add(w, filters);
            setAdding(false);
          }}
        />
      ) : null}
    </div>
  );
}
