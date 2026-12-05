/** @jsxImportSource react */
import { useId, type HTMLAttributes, type ReactNode } from 'react';
import { initialsOf } from '../../services/classes.mts';
import { cx, useKitClass } from './context.tsx';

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
  /** A heading. With it the card is a `section` that the heading labels. */
  title?: string;
  /** A line under the heading. */
  description?: ReactNode;
  /** Controls on the right of the heading, for example a range select. */
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}

export function Card({ title, description, actions, className, children }: CardProps): ReactNode {
  const k = useKitClass('card');
  const id = useId();
  if (!title) {
    return (
      <div className={cx(k('root'), className)}>
        {actions ? <div className={k('actions')}>{actions}</div> : null}
        <div className={k('body')}>{children}</div>
      </div>
    );
  }
  return (
    <section className={cx(k('root'), className)} aria-labelledby={`${id}-title`}>
      <div className={k('header')}>
        <h3 id={`${id}-title`} className={k('title')}>
          {title}
        </h3>
        {actions ? <div className={k('actions')}>{actions}</div> : null}
      </div>
      {description ? <p className={k('description')}>{description}</p> : null}
      <div className={k('body')}>{children}</div>
    </section>
  );
}
