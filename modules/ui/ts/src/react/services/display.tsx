/** @jsxImportSource react */
import { createContext, useContext, useId, useLayoutEffect, useSyncExternalStore, type HTMLAttributes, type ReactNode } from 'react';
import { initialsOf } from '../../services/classes.mts';
import { formatCount } from '../../services/kit-rules.mts';
import { cx, useKitClass } from './context.tsx';
import { useLocale } from './facts.tsx';
import { SectionHead } from './section-head.tsx';
import '../../services/kit-css/skeleton.css';
import '../../services/kit-css/display.css';

export type BadgeTone = 'neutral' | 'primary' | 'secondary' | 'tertiary' | 'success' | 'warning' | 'error' | 'info';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

export function Badge({ tone, className, children, ...rest }: BadgeProps): ReactNode {
  const k = useKitClass('badge');
  return (
    <span {...rest} className={cx(k('root', tone ?? 'neutral'), className)}>
      {children}
    </span>
  );
}

export interface CountProps {
  /** Null draws a placeholder of the pill size until the first answer. Undefined draws nothing. */
  value: number | null | undefined;
  /** The unit for assistive technology: "projects" reads "1,284 projects". */
  label?: string;
  /** Default: the locale of the nearest `FactsProvider`, else `en-US`. */
  locale?: string;
  className?: string;
}

/** A number in a neutral pill, beside a title or on a tab. */
export function Count({ value, label, locale, className }: CountProps): ReactNode {
  const k = useKitClass('count');
  const pageLocale = useLocale();
  if (value === undefined) return null;
  if (value === null) return <Skeleton className={cx(k('root', 'loading'), className)} />;
  return (
    <Badge className={cx(k('root'), className)}>
      {formatCount(value, locale ?? pageLocale)}
      {label ? <span className={k('label')}> {label}</span> : null}
    </Badge>
  );
}

export interface AvatarProps {
  /** The person or thing the avatar shows. It is the image's text alternative. */
  name: string;
  src?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/** An image with `alt`, or the initials with `role="img"` and the name as its label. */
export function Avatar({ name, src, size, className }: AvatarProps): ReactNode {
  const k = useKitClass('avatar');
  if (src) {
    return (
      <span className={cx(k('root', size ?? 'md'), className)}>
        <img className={k('image')} src={src} alt={name} />
      </span>
    );
  }
  return (
    <span className={cx(k('root', size ?? 'md'), className)} role="img" aria-label={name}>
      <span className={k('initials')} aria-hidden="true">
        {initialsOf(name)}
      </span>
    </span>
  );
}

export interface SkeletonProps {
  width?: string;
  height?: string;
  shape?: 'text' | 'rect' | 'circle';
  className?: string;
}

/** A loading placeholder. Hidden from assistive technology: mark the loading region `aria-busy`. */
export function Skeleton({ width, height, shape, className }: SkeletonProps): ReactNode {
  const k = useKitClass('skeleton');
  return <span className={cx(k('root', shape ?? 'text'), className)} aria-hidden="true" style={{ width, height }} />;
}

export interface CardProps {
  /** A heading, text or a node. With it the card is a `section` that the heading labels, under a level 2 section head. */
  title?: ReactNode;
  /** A line under the heading. */
  description?: ReactNode;
  /** The text of an (i) tooltip after the heading. */
  hint?: string;
  /** A badge after the heading. */
  status?: ReactNode;
  /** Controls on the right of the heading, for example a range select. */
  actions?: ReactNode;
  /** A read runs again while the body shows the last answer: the body dims to 60 % under a 2 px bar at the top. */
  refreshing?: boolean;
  className?: string;
  children?: ReactNode;
}

/** The head parts that a titled card gives to the frame around it. */
export interface CardHead {
  title: ReactNode;
  description?: ReactNode;
  hint?: string | undefined;
  status?: ReactNode;
  actions?: ReactNode;
  /** The card reads again: the frame dims its body and draws its progress bar. */
  refreshing?: boolean;
}

/**
 * A frame that draws the head of the card inside it, for example a dashboard widget frame. The
 * first titled card that claims it gives its head to the frame and draws only its body. Another
 * titled card in the same frame keeps its own head.
 */
export interface CardFrame {
  claim(owner: string, head: CardHead): void;
  release(owner: string): void;
  /** The id of the card that holds the head, or null. */
  owner(): string | null;
  /** The head of that card, or null. */
  head(): CardHead | null;
  subscribe(listener: () => void): () => void;
}

export const CardFrameContext = createContext<CardFrame | null>(null);

export function createCardFrame(): CardFrame {
  let owner: string | null = null;
  let head: CardHead | null = null;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };
  return {
    claim(id, next) {
      if (owner !== null && owner !== id) return;
      owner = id;
      head = next;
      notify();
    },
    release(id) {
      if (owner !== id) return;
      owner = null;
      head = null;
      notify();
    },
    owner: () => owner,
    head: () => head,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const noFrame = (): (() => void) => () => undefined;

export function Card({ title, description, hint, status, actions, refreshing, className, children }: CardProps): ReactNode {
  const k = useKitClass('card');
  const id = useId();
  const frame = useContext(CardFrameContext);
  const framed = frame !== null && Boolean(title);
  const owner = useSyncExternalStore(frame?.subscribe ?? noFrame, () => frame?.owner() ?? null, () => null);
  const busy = refreshing ?? false;
  // Each render gives the frame the current head, so the frame head follows the card props.
  useLayoutEffect(() => {
    if (framed) frame.claim(id, { title, description, hint, status, actions, refreshing: busy });
  });
  useLayoutEffect(() => (framed ? () => frame.release(id) : undefined), [frame, framed, id]);
  if (framed && (owner === null || owner === id)) {
    return (
      <CardFrameContext.Provider value={null}>
        <div className={cx(k('body'), className)}>{children}</div>
      </CardFrameContext.Provider>
    );
  }
  const progress = busy ? <div className={k('progress')} aria-hidden="true" /> : null;
  if (!title) {
    return (
      <div className={cx(k('root', busy && 'refreshing'), className)} aria-busy={busy ? 'true' : undefined}>
        {progress}
        {actions ? <div className={k('actions')}>{actions}</div> : null}
        <div className={k('body')}>{children}</div>
      </div>
    );
  }
  return (
    <section className={cx(k('root', busy && 'refreshing'), className)} aria-labelledby={`${id}-title`} aria-busy={busy ? 'true' : undefined}>
      {progress}
      <SectionHead
        level={2}
        title={title}
        description={description}
        hint={hint}
        status={status}
        actions={actions}
        titleId={`${id}-title`}
        className={k('header')}
        classes={{ title: k('title'), description: k('description'), actions: k('actions') }}
      />
      <div className={k('body')}>{children}</div>
    </section>
  );
}
