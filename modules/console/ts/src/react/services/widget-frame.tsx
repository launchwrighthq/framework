// The frame of a dashboard widget: a level 3 section head with the range picker, the filter selects
// and a menu with Hide, and below it the widget body. A titled Card in the body gives its head to
// the frame. A widget that throws shows a one-line error with Retry in the frame.
import { Button, CardFrameContext, type CardFrame, createCardFrame, cx, Menu, SectionHead, Select, Skeleton, useKitClass } from '@launchwrighthq/ui/react';
import { Component, type DragEvent, type ReactNode, useId, useState, useSyncExternalStore } from 'react';
import { RangeSelect, useT } from './charts.tsx';
import type { Poll } from './data.mts';
import { Kebab } from './grid-row-actions.tsx';
import type { WidgetDef, WidgetProps } from './widgets.tsx';

const DRAG_TYPE = 'application/x-lw-widget';

/**
 * The data of a poll in a widget body. A read that failed while no answer is on screen throws, so
 * the frame shows the error with Retry. A failed read after a good one keeps the good answer.
 */
export function widgetData<T>(poll: Poll<T>): T | undefined {
  if (poll.error !== null && poll.data === undefined) throw poll.error;
  return poll.data;
}

function CalendarGlyph(): ReactNode {
  return (
    <svg className="lw-console-widget-calendar" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true" focusable="false">
      <path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4" />
    </svg>
  );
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
    if (error === null) return this.props.children;
    return (
      <p className="lw-console-widget-error" role="alert">
        <span className="lw-console-widget-error-text" title={error.message}>
          Could not load: {error.message}
        </span>
        <Button variant="ghost" size="sm" onClick={this.props.onRetry}>
          Retry
        </Button>
      </p>
    );
  }
}

interface HeadProps {
  frame: CardFrame;
  widget: WidgetDef;
  titleId: string;
  controls: ReactNode;
}

/** The section head of the frame. It shows the head of a titled Card in the body, else the widget title. */
function FrameHead({ frame, widget, titleId, controls }: HeadProps): ReactNode {
  const card = useSyncExternalStore(frame.subscribe, frame.head, frame.head);
  return (
    <SectionHead
      level={3}
      className="lw-console-widget-head"
      titleId={titleId}
      title={card?.title ?? widget.title}
      description={card?.description}
      hint={card?.hint ?? widget.hint}
      status={card?.status}
      actions={
        <>
          {card?.actions}
          {controls}
        </>
      }
    />
  );
}

function Controls({ widget, choice, onChange, onHide }: { widget: WidgetDef; choice: WidgetProps; onChange: (choice: WidgetProps) => void; onHide: () => void }): ReactNode {
  const t = useT();
  return (
    <>
      {choice.range !== null && widget.ranges !== undefined ? (
        <div className="lw-console-widget-range">
          <CalendarGlyph />
          <RangeSelect value={choice.range} ranges={widget.ranges} label={`${widget.title}: ${t('console.range.label')}`} onChange={(range) => onChange({ ...choice, range })} />
        </div>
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
      <Menu
        className="lw-console-row-menu lw-console-widget-menu"
        label={
          <>
            <Kebab />
            <span className="lw-console-sr-only">{`${widget.title}: menu`}</span>
          </>
        }
        items={[{ id: 'hide', label: 'Hide', onSelect: onHide }]}
      />
    </>
  );
}

export interface WidgetFrameProps {
  widget: WidgetDef;
  /** The range and filters the widget shows. */
  choice: WidgetProps;
  onChange: (choice: WidgetProps) => void;
  onHide: () => void;
  /** False while the saved choice is still loading: the body waits, so it reads once. Default true. */
  ready?: boolean;
  /** Edit mode: a grip before the title drags the frame onto another frame. */
  editing?: boolean;
  /** Another frame was dropped on this one: `from` is its widget id. */
  onDropWidget?: (from: string) => void;
}

export function WidgetFrame({ widget, choice, onChange, onHide, ready = true, editing = false, onDropWidget }: WidgetFrameProps): ReactNode {
  const card = useKitClass('card');
  const titleId = `${useId()}-title`;
  const [frame] = useState(createCardFrame);
  const [attempt, setAttempt] = useState(0);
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
    <section className={cx(card('root'), 'lw-console-widget-frame')} aria-labelledby={titleId} data-editing={editing ? 'true' : undefined} onDragOver={over} onDrop={drop}>
      <div className="lw-console-widget-top">
        {editing ? (
          <span className="lw-console-widget-grip" draggable title={`Drag ${widget.title}`} onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, widget.id)}>
            <GripGlyph />
          </span>
        ) : null}
        <FrameHead frame={frame} widget={widget} titleId={titleId} controls={<Controls widget={widget} choice={choice} onChange={onChange} onHide={onHide} />} />
      </div>
      <div className="lw-console-widget-body">
        {ready ? (
          <WidgetBoundary key={attempt} onRetry={() => setAttempt((n) => n + 1)}>
            <CardFrameContext.Provider value={frame}>
              <Body range={choice.range} filters={choice.filters} />
            </CardFrameContext.Provider>
          </WidgetBoundary>
        ) : (
          <Skeleton shape="rect" height="48px" />
        )}
      </div>
    </section>
  );
}
