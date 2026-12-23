// The widget drawer of the dashboard board: every widget that the operator may see, under its
// group, with a search. A row adds its widget by its button, or by a drag onto the board. The
// drawer is not modal, so the board stays live beside it.
import { Alert, Button, EmptyState, Input } from '@launchwrighthq/ui/react';
import RotateCcw from 'lucide-react/icons/rotate-ccw';
import { type DragEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { MAX_WIDGETS } from './board-layout.mts';
import { useT } from './chart-frame.tsx';
import type { Translate } from './i18n.mts';
import { Icon } from './icons.tsx';
import type { WidgetDef } from './widgets.tsx';
import './css/board.css';

export interface WidgetDrawerProps {
  /** The widgets that the operator may add, in the order of the drawer. */
  widgets: readonly WidgetDef[];
  /** The ids on the board and how often each one is there. An entity widget can be there more than once. */
  placed: ReadonlyMap<string, number>;
  /** The board holds its most widgets. */
  full: boolean;
  /** The board is the default one, so Reset has nothing to do. */
  isDefault: boolean;
  onAdd: (widget: WidgetDef) => void;
  /** Removes the one widget with this id. */
  onRemove: (widget: WidgetDef) => void;
  onReset: () => void;
  /** The operator drags the row of this widget. Null when the drag ends. */
  onDrag: (widget: WidgetDef | null) => void;
  onClose: () => void;
}

const matches = (widget: WidgetDef, query: string): boolean => `${widget.title} ${widget.hint ?? ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase());

/** The widgets under their headings, in the order of the first widget of each. */
function groupsOf(widgets: readonly WidgetDef[], t: Translate): Array<[string, WidgetDef[]]> {
  const groups = new Map<string, WidgetDef[]>();
  for (const widget of widgets) {
    const group = t(widget.group ?? 'console.board.other');
    groups.set(group, [...(groups.get(group) ?? []), widget]);
  }
  return [...groups];
}

type RowProps = Pick<WidgetDrawerProps, 'full' | 'onAdd' | 'onRemove' | 'onDrag'> & { widget: WidgetDef; count: number };

function DrawerRow({ widget, count, full, onAdd, onRemove, onDrag }: RowProps): ReactNode {
  const t = useT();
  const card = useRef<HTMLSpanElement>(null);
  const added = count > 0 && widget.entity === undefined;
  const addable = !added && !full;
  const icon = widget.icon ?? 'layout-grid';
  const start = (event: DragEvent): void => {
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.setData('text/plain', widget.id);
    if (card.current !== null) event.dataTransfer.setDragImage(card.current, 24, 24);
    onDrag(widget);
  };
  return (
    <li className="lw-console-drawer-row" data-option={widget.id} draggable={addable} onDragStart={start} onDragEnd={() => onDrag(null)}>
      <span className="lw-console-drawer-icon" aria-hidden="true">
        <Icon name={icon} size={16} />
      </span>
      <span className="lw-console-drawer-text">
        <strong>{widget.title}</strong>
        {widget.hint === undefined ? null : <small>{widget.hint}</small>}
      </span>
      {added ? (
        <span className="lw-console-drawer-added">
          <Icon name="check" size={16} />
          {t('console.board.added')}
        </span>
      ) : (
        <Button variant="secondary" size="sm" disabled={full} aria-label={t('console.board.addOne', { title: widget.title })} onClick={() => onAdd(widget)}>
          {t(widget.entity === undefined ? 'console.board.addShort' : 'console.board.addEntity')}
        </Button>
      )}
      {count === 1 ? (
        <Button variant="ghost" size="icon-sm" aria-label={t('console.board.removeOne', { title: widget.title })} icon={<Icon name="trash-2" size={16} />} onClick={() => onRemove(widget)} />
      ) : null}
      {/* The picture of the drag: a small card in place of the whole row. */}
      <span ref={card} className="lw-console-drawer-card" aria-hidden="true">
        <Icon name={icon} size={16} />
        {widget.title}
      </span>
    </li>
  );
}

function DrawerHead({ isDefault, onReset, onClose, titleId }: Pick<WidgetDrawerProps, 'isDefault' | 'onReset' | 'onClose'> & { titleId: string }): ReactNode {
  const t = useT();
  return (
    <div className="lw-console-drawer-head">
      <h2 id={titleId} className="lw-console-drawer-title">{t('console.board.add')}</h2>
      <Button variant="outline" size="sm" icon={<RotateCcw size={16} aria-hidden="true" />} disabled={isDefault} onClick={onReset}>
        {t('console.board.reset')}
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label={t('console.form.close')} icon={<Icon name="x" size={16} />} onClick={onClose} />
    </div>
  );
}

export function WidgetDrawer({ widgets, placed, full, isDefault, onReset, onClose, ...actions }: WidgetDrawerProps): ReactNode {
  const t = useT();
  const titleId = `${useId()}-title`;
  const panel = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const text = query.trim();
  const shown = widgets.filter((widget) => matches(widget, text));
  useEffect(() => {
    const before = document.activeElement;
    panel.current?.querySelector('input')?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);
  return (
    <div
      ref={panel}
      className="lw-console-drawer"
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.stopPropagation();
        onClose();
      }}
    >
      <DrawerHead isDefault={isDefault} onReset={onReset} onClose={onClose} titleId={titleId} />
      <div className="lw-console-drawer-search">
        <Input
          label={t('console.board.search')}
          labelHidden
          placeholder={t('console.board.search')}
          icon={<Icon name="search" size={16} />}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          end={text === '' ? undefined : <Button variant="ghost" size="icon-xs" aria-label={t('console.board.clearSearch')} icon={<Icon name="x" size={14} />} onClick={() => setQuery('')} />}
        />
        {full ? <Alert tone="info">{t('console.board.full', { max: MAX_WIDGETS })}</Alert> : null}
      </div>
      <div className="lw-console-drawer-list">
        {shown.length === 0 ? <EmptyState icon={<Icon name="search" size={20} />} title={t('console.board.none')} description={t('console.board.noneText')} /> : null}
        {groupsOf(shown, t).map(([group, rows]) => (
          <section key={group} aria-label={group}>
            <h3>{group}</h3>
            <ul>
              {rows.map((widget) => (
                <DrawerRow key={widget.id} {...actions} widget={widget} count={placed.get(widget.id) ?? 0} full={full} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
