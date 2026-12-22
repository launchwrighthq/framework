// The frame of a dashboard widget: a level 3 section head with the range picker, the filter selects
// and a menu, and below it the widget body. A titled Card in the body gives its head to
// the frame. A widget that throws shows a one-line error with Retry in the frame. A refetch keeps
// the body at 60 % under a 2 px bar at the top of the frame.
import { BlockSkeleton, Button, CardFrameContext, type CardFrame, createCardFrame, cx, Menu, type MenuEntry, SectionHead, Select, useKitClass } from '@launchwrighthq/ui/react';
import { Component, createContext, type DragEvent, type KeyboardEvent, type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { useT } from './chart-frame.tsx';
import { RangeSelect } from './chart-range.tsx';
import type { Poll } from './data.mts';
import { Kebab } from './grid-row-actions.tsx';
import type { Translate } from './i18n.mts';
import { Icon } from './icons.tsx';
import type { WidgetDef, WidgetProps } from './widgets.tsx';
import './css/row-menu.css';
import './css/widget.css';

const DRAG_TYPE = 'application/x-lw-widget';
/** The placeholder height of a widget that names no placeholder: about three lines of text. */
const BLOCK_HEIGHT = 96;

/** Where a widget body tells its frame that a read runs over the answer on screen. */
const WidgetReadContext = createContext<((refreshing: boolean) => void) | null>(null);

/**
 * The data of a poll in a widget body. A failed read throws, so the frame shows the error with
 * Retry in place of the body. Undefined until the first answer.
 */
export function widgetData<T>(poll: Poll<T>): T | undefined {
  if (poll.error !== null) throw poll.error;
  return poll.data;
}

/**
 * `widgetData` for a widget body, and it tells the frame when a read runs over an answer on
 * screen. The frame then dims the body under its progress bar.
 */
export function useWidgetData<T>(poll: Poll<T>): T | undefined {
  const report = useContext(WidgetReadContext);
  const refreshing = poll.loading && poll.data !== undefined;
  useEffect(() => {
    report?.(refreshing);
  }, [report, refreshing]);
  useEffect(() => () => report?.(false), [report]);
  return widgetData(poll);
}

function GripGlyph(): ReactNode {
  return (
    <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor" aria-hidden="true" focusable="false">
      {[3, 8, 13].map((y) => (
        <g key={y}>
          <circle cx="3" cy={y} r="1.4" />
          <circle cx="9" cy={y} r="1.4" />
        </g>
      ))}
    </svg>
  );
}

interface BoundaryProps {
  onRetry: () => void;
  t: Translate;
  children: ReactNode;
}

/** Catches an error of the widget body and shows it on one line with Retry. */
class WidgetBoundary extends Component<BoundaryProps, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override render(): ReactNode {
    const { error } = this.state;
    const { t } = this.props;
    if (error === null) return this.props.children;
    return (
      <p className="lw-console-widget-error" role="alert">
        <span className="lw-console-widget-error-text" title={error.message}>
          {t('console.widget.failed', { message: error.message })}
        </span>
        <Button variant="ghost" size="sm" onClick={this.props.onRetry}>
          {t('console.widget.retry')}
        </Button>
      </p>
    );
  }
}

/** What a board in edit mode gives each frame: the keys of the grip and the Remove of the menu. */
export interface WidgetFrameEdit {
  /** The operator moves the widget by its grip. */
  lifted: boolean;
  onGripKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onRemove: () => void;
}

/** The grip of a board in edit mode. The board moves the frame by the pointer and by its keys. */
function Grip({ title, edit }: { title: string; edit: WidgetFrameEdit }): ReactNode {
  const t = useT();
  return (
    <button type="button" className="lw-console-widget-grip" aria-label={t('console.board.move', { title })} aria-pressed={edit.lifted} onKeyDown={edit.onGripKeyDown}>
      <GripGlyph />
    </button>
  );
}

interface HeadProps {
  frame: CardFrame;
  widget: WidgetDef;
  entity: string | undefined;
  titleId: string;
  controls: ReactNode;
}

/** The section head of the frame. It shows the head of a titled Card in the body, else the widget title. */
function FrameHead({ frame, widget, entity, titleId, controls }: HeadProps): ReactNode {
  const card = useSyncExternalStore(frame.subscribe, frame.head, frame.head);
  const Label = widget.entity?.Label;
  const name = Label !== undefined && entity !== undefined ? <Label entity={entity} /> : null;
  return (
    <SectionHead
      level={3}
      className="lw-console-widget-head"
      titleId={titleId}
      title={card?.title ?? widget.title}
      description={card?.description}
      hint={card?.hint ?? widget.hint}
      status={
        name === null ? (
          card?.status
        ) : (
          <span className="lw-console-widget-entity">
            {name}
            {card?.status}
          </span>
        )
      }
      actions={
        <>
          {card?.actions}
          {controls}
        </>
      }
    />
  );
}

interface ControlsProps {
  widget: WidgetDef;
  choice: WidgetProps;
  onChange: (choice: WidgetProps) => void;
  /** The entries of the menu. With none the frame has no menu. */
  menu: readonly MenuEntry[];
}

function Controls({ widget, choice, onChange, menu }: ControlsProps): ReactNode {
  const t = useT();
  return (
    <>
      {choice.range !== null && widget.ranges !== undefined ? (
        <RangeSelect
          variant="ghost"
          value={choice.range}
          ranges={widget.ranges}
          custom={widget.customRange !== false}
          label={`${widget.title}: ${t('console.range.label')}`}
          onChange={(range) => onChange({ ...choice, range })}
        />
      ) : null}
      {(widget.filters ?? []).map((f) => (
        <Select
          key={f.key}
          className="lw-console-widget-filter"
          label={`${widget.title}: ${f.label}`}
          options={[...f.options]}
          value={choice.filters[f.key]}
          onChange={(e) => onChange({ ...choice, filters: { ...choice.filters, [f.key]: e.target.value } })}
        />
      ))}
      {menu.length === 0 ? null : (
        <Menu
          className="lw-console-row-menu lw-console-widget-menu"
          align="end"
          label={
            <>
              <Kebab />
              <span className="lw-console-sr-only">{t('console.widget.menu', { title: widget.title })}</span>
            </>
          }
          items={menu}
        />
      )}
    </>
  );
}

export interface WidgetFrameProps {
  widget: WidgetDef;
  /** The range, the filters and the entity the widget shows. */
  choice: WidgetProps;
  onChange: (choice: WidgetProps) => void;
  /** Hide in the menu. Absent: no Hide. */
  onHide?: (() => void) | undefined;
  /** Edit mode of a board that moves frames by a grip button. It replaces Hide with Remove. */
  edit?: WidgetFrameEdit | undefined;
  /** False while the saved choice is still loading: the body waits, so it reads once, and the frame draws the widget placeholder. Default true. */
  ready?: boolean;
  /** Edit mode of a board with a drop on another frame: a grip before the title drags the frame. */
  editing?: boolean;
  /** Another frame was dropped on this one: `from` is its widget id. */
  onDropWidget?: (from: string) => void;
  /** The height in pixels that a `fit` frame needs for its content, on mount and after each change of it. */
  onFit?: ((height: number) => void) | undefined;
}

/** The border box height that `frame` needs for its head and `body`, whatever height it has. */
function naturalHeight(frame: HTMLElement, body: HTMLElement): number {
  const below = Number.parseFloat(getComputedStyle(frame).paddingBottom) || 0;
  return body.offsetTop + body.offsetHeight + below + frame.offsetHeight - frame.clientHeight;
}

/** The ref of the body of a `fit` frame: it reports the height that the frame needs while `onFit` is given. */
function useFitReport(onFit: ((height: number) => void) | undefined): (body: HTMLElement | null) => void {
  const report = useRef(onFit);
  useEffect(() => {
    report.current = onFit;
  }, [onFit]);
  const observer = useRef<ResizeObserver | null>(null);
  return useCallback((body: HTMLElement | null) => {
    observer.current?.disconnect();
    const frame = body?.parentElement;
    if (!body || !frame) return;
    const measure = (): void => {
      // A hidden board measures 0, which is not the height of the content.
      if (body.offsetHeight > 0) report.current?.(naturalHeight(frame, body));
    };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    observer.current = new ResizeObserver(measure);
    for (const part of frame.children) observer.current.observe(part);
  }, []);
}

function menuOf({ edit, onHide }: Pick<WidgetFrameProps, 'edit' | 'onHide'>, t: Translate): MenuEntry[] {
  if (edit !== undefined) return [{ id: 'remove', label: t('console.board.remove'), icon: <Icon name="trash-2" size={16} />, onSelect: edit.onRemove }];
  return onHide === undefined ? [] : [{ id: 'hide', label: t('console.widget.hide'), onSelect: onHide }];
}

export function WidgetFrame({ widget, choice, onChange, onHide, edit, ready = true, editing = false, onDropWidget, onFit }: WidgetFrameProps): ReactNode {
  const card = useKitClass('card');
  const t = useT();
  const titleId = `${useId()}-title`;
  const [frame] = useState(createCardFrame);
  const [attempt, setAttempt] = useState(0);
  const [reading, setReading] = useState(false);
  // A boolean snapshot: the frame renders again only when the Card starts or stops a refetch, not on each claim.
  const cardRefreshing = (): boolean => frame.head()?.refreshing ?? false;
  const cardReads = useSyncExternalStore(frame.subscribe, cardRefreshing, cardRefreshing);
  const refreshing = ready && (reading || cardReads);
  const measure = useFitReport(onFit);
  const Body = widget.component;
  const dropping = editing && onDropWidget !== undefined;
  const over = (e: DragEvent): void => {
    if (dropping && e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault();
  };
  const drop = (e: DragEvent): void => {
    const from = e.dataTransfer.getData(DRAG_TYPE);
    if (!dropping || from === '') return;
    e.preventDefault();
    onDropWidget(from);
  };
  return (
    <section
      className={cx(card('root', refreshing && 'refreshing'), 'lw-console-widget-frame')}
      aria-labelledby={titleId}
      aria-busy={refreshing ? 'true' : undefined}
      data-editing={editing || edit !== undefined ? 'true' : undefined}
      data-bleed={widget.bleed === true ? 'true' : undefined}
      data-fit={widget.fit === true ? 'true' : undefined}
      onDragOver={over}
      onDrop={drop}
    >
      {refreshing ? <div className={card('progress')} aria-hidden="true" /> : null}
      <div className="lw-console-widget-top">
        {edit === undefined ? null : <Grip title={widget.title} edit={edit} />}
        {editing ? (
          <span className="lw-console-widget-grip" draggable title={t('console.widget.drag', { title: widget.title })} onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, widget.id)}>
            <GripGlyph />
          </span>
        ) : null}
        <FrameHead
          frame={frame}
          widget={widget}
          entity={choice.entity}
          titleId={titleId}
          controls={<Controls widget={widget} choice={choice} onChange={onChange} menu={menuOf({ edit, onHide }, t)} />}
        />
      </div>
      <div ref={widget.fit === true ? measure : undefined} className="lw-console-widget-body">
        {ready ? (
          <WidgetBoundary key={attempt} t={t} onRetry={() => setAttempt((n) => n + 1)}>
            <WidgetReadContext.Provider value={setReading}>
              <CardFrameContext.Provider value={frame}>
                <Body {...choice} />
              </CardFrameContext.Provider>
            </WidgetReadContext.Provider>
          </WidgetBoundary>
        ) : (
          (widget.placeholder ?? <BlockSkeleton height={BLOCK_HEIGHT} />)
        )}
      </div>
    </section>
  );
}
