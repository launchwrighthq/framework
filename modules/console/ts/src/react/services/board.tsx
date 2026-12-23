// @launchwrighthq/console/react/board: the dashboard board with its drawer. It loads
// react-grid-layout, so it has its own path. `defineWidget`, `WidgetContext` and `WidgetFrame` are
// on `@launchwrighthq/console/react`.
import { Alert, Badge, Button, EmptyState } from '@launchwrighthq/ui/react';
import { type ReactNode, useContext, useMemo, useState } from 'react';
import { WidgetDrawer } from './board-drawer.tsx';
import { EntityDialog } from './board-entity.tsx';
import { BoardGrid } from './board-grid.tsx';
import { appendItem, type BoardRef, itemKey, sizeOf } from './board-layout.mts';
import { type BoardState, useBoardState } from './board-state.mts';
import { useT } from './chart-frame.tsx';
import { useConsole } from './context.tsx';
import { Icon } from './icons.tsx';
import { PageActions } from './page-actions.tsx';
import { type BoardItem, visibleWidgets, WidgetContext, type WidgetDef } from './widgets.tsx';
import './css/board.css';

export { WidgetDrawer, type WidgetDrawerProps } from './board-drawer.tsx';
export { EntityDialog, type EntityDialogProps } from './board-entity.tsx';
export { MAX_WIDGETS } from './board-layout.mts';

export interface WidgetBoardProps {
  widgets?: readonly WidgetDef[];
  /**
   * Draws the board with no grip, menu, corner or drawer, and saves nothing, for a view of the board
   * of another operator. A new range stays until the page closes.
   */
  readOnly?: boolean;
  /** With `readOnly`: the `dashboard.layout` value to draw. Absent: the default board. */
  layout?: unknown;
  /** With `readOnly`: the name of the operator whose board this is. */
  owner?: string;
}

const NO_WIDGETS: readonly WidgetDef[] = [];

/** Where a widget goes: the board after `place` puts it there. */
interface Placing {
  widget: WidgetDef;
  place: (ref: BoardRef) => BoardItem[];
}

interface ActionsProps {
  editing: boolean;
  editable: boolean;
  drawer: boolean;
  onEdit: () => void;
  onDone: () => void;
  onDrawer: () => void;
}

/** The buttons on the title line. */
function BoardActions({ editing, editable, drawer, onEdit, onDone, onDrawer }: ActionsProps): ReactNode {
  const t = useT();
  if (!editing) {
    return (
      <Button className="lw-console-board-action" variant="secondary" disabled={!editable} onClick={onEdit}>
        {t('console.board.edit')}
      </Button>
    );
  }
  return (
    <>
      <Button variant="secondary" icon={<Icon name="plus" size={16} />} aria-label={t('console.board.add')} aria-haspopup="dialog" aria-expanded={drawer} onClick={onDrawer}>
        <span className="lw-console-board-wide">{t('console.board.add')}</span>
        <span className="lw-console-board-narrow">{t('console.board.addShort')}</span>
      </Button>
      <Button className="lw-console-board-action" onClick={onDone}>{t('console.board.done')}</Button>
    </>
  );
}

/** The mark of a read-only board beside the page title, and whose board it is. */
function ReadOnlyMark({ owner }: { owner: string | undefined }): ReactNode {
  const t = useT();
  return (
    <>
      <span className="lw-console-board-readonly">
        <Badge>
          <Icon name="eye" size={12} />
          {t('console.board.readOnly')}
        </Badge>
      </span>
      {owner === undefined ? null : <span className="lw-console-board-owner">{t('console.board.owner', { name: owner })}</span>}
    </>
  );
}

/** A failed read or save, over the board. The board stays as the operator left it. */
function BoardFailure({ failure, retry }: Pick<BoardState, 'failure' | 'retry'>): ReactNode {
  const t = useT();
  if (failure === null) return null;
  const action = (
    <Button variant="secondary" size="sm" onClick={retry}>
      {t('console.widget.retry')}
    </Button>
  );
  return (
    <Alert tone="error" title={t(failure === 'read' ? 'console.board.readFailed' : 'console.board.saveFailed')} action={action}>
      {t(failure === 'read' ? 'console.board.readFailedText' : 'console.board.saveFailedText')}
    </Alert>
  );
}

const countById = (items: readonly BoardItem[]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const { id } of items) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
};

/**
 * The dashboard board: `widgets` and the widgets of `WidgetContext` (a later one with the same id
 * wins) on four, two or one columns by the width of the board. In edit mode a widget moves by its
 * grip and sizes by its corner, also with the keyboard, and the drawer adds and removes widgets.
 * Each change saves in the preference `dashboard.layout`. The buttons sit on the page title line.
 */
export function WidgetBoard({ widgets: own = NO_WIDGETS, readOnly = false, layout, owner }: WidgetBoardProps): ReactNode {
  const { can, me } = useConsole();
  const t = useT();
  const provided = useContext(WidgetContext);
  const offered = useMemo(() => visibleWidgets([...own, ...provided], can, me.modules), [own, provided, can, me.modules]);
  const widgets = useMemo(() => new Map(offered.map((w) => [w.id, w])), [offered]);
  const board = useBoardState({ widgets, readOnly, layout });
  const [asked, setAsked] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [dragged, setDragged] = useState<WidgetDef | null>(null);
  const [picking, setPicking] = useState<Placing | null>(null);
  const editing = asked && board.editable;

  const put = ({ widget, place }: Placing): void => {
    if (widget.entity !== undefined) setPicking({ widget, place });
    else board.add({ id: widget.id }, place({ id: widget.id }));
  };
  const removeById = ({ id }: WidgetDef): void => {
    const item = board.items.find((one) => one.id === id);
    if (item !== undefined) board.remove(item);
  };
  const done = (): void => {
    setAsked(false);
    setDrawer(false);
  };
  return (
    <div className="lw-console-board" data-read-only={readOnly ? 'true' : undefined}>
      <PageActions>
        {readOnly ? (
          <ReadOnlyMark owner={owner} />
        ) : (
          <BoardActions editing={editing} editable={board.editable} drawer={drawer} onEdit={() => setAsked(true)} onDone={done} onDrawer={() => setDrawer(!drawer)} />
        )}
      </PageActions>
      <BoardFailure failure={board.failure} retry={board.retry} />
      {board.items.length === 0 && offered.length > 0 ? <EmptyState icon={<Icon name="layout-grid" size={20} />} title={t('console.board.empty')} /> : null}
      <BoardGrid
        items={board.items}
        widgets={widgets}
        choices={board.choices}
        ready={board.ready}
        editing={editing}
        dropping={editing ? dragged : null}
        onChange={board.change}
        onChoose={board.choose}
        onRemove={board.remove}
        onDrop={(widget, place) => {
          setDragged(null);
          put({ widget, place });
        }}
      />
      {editing && drawer ? (
        <WidgetDrawer
          widgets={offered}
          placed={countById(board.items)}
          full={board.full}
          isDefault={board.isDefault}
          onAdd={(widget) => put({ widget, place: (ref) => appendItem(board.items, ref, sizeOf(widget)) })}
          onRemove={removeById}
          onReset={board.reset}
          onDrag={setDragged}
          onClose={() => setDrawer(false)}
        />
      ) : null}
      {picking === null ? null : (
        <EntityDialog
          widget={picking.widget}
          placed={new Set(board.items.map(itemKey))}
          onClose={() => setPicking(null)}
          onAdd={(entity) => {
            const ref = { id: picking.widget.id, entity };
            board.add(ref, picking.place(ref));
            setPicking(null);
          }}
        />
      )}
    </div>
  );
}
