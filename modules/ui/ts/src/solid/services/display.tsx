/** @jsxImportSource solid-js */
import { createUniqueId, Show, splitProps, type JSX } from 'solid-js';
import { initialsOf } from '../../services/classes.mts';
import { formatCount } from '../../services/kit-rules.mts';
import { cx, useKitClass } from './context.tsx';
import { useLocale } from './facts.tsx';
import { SectionHead } from './section-head.tsx';
import '../../services/kit-css/skeleton.css';
import '../../services/kit-css/display.css';

export type BadgeTone = 'neutral' | 'primary' | 'secondary' | 'tertiary' | 'success' | 'warning' | 'error' | 'info';

export interface BadgeProps extends JSX.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

export function Badge(props: BadgeProps): JSX.Element {
  const k = useKitClass('badge');
  const [local, rest] = splitProps(props, ['tone', 'class', 'children']);
  return (
    <span {...rest} class={cx(k('root', local.tone ?? 'neutral'), local.class)}>
      {local.children}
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
  class?: string;
}

/** A number in a neutral pill, beside a title or on a tab. */
export function Count(props: CountProps): JSX.Element {
  const k = useKitClass('count');
  const pageLocale = useLocale();
  return (
    <Show when={props.value !== undefined}>
      <Show when={props.value !== null} fallback={<Skeleton class={cx(k('root', 'loading'), props.class)} />}>
        <Badge class={cx(k('root'), props.class)}>
          {formatCount(props.value as number, props.locale ?? pageLocale)}
          <Show when={props.label}>
            <span class={k('label')}> {props.label}</span>
          </Show>
        </Badge>
      </Show>
    </Show>
  );
}

export interface AvatarProps {
  /** The person or thing the avatar shows. It is the image's text alternative. */
  name: string;
  src?: string;
  size?: 'sm' | 'md' | 'lg';
  class?: string;
}

/** An image with `alt`, or the initials with `role="img"` and the name as its label. */
export function Avatar(props: AvatarProps): JSX.Element {
  const k = useKitClass('avatar');
  return (
    <Show
      when={props.src}
      fallback={
        <span class={cx(k('root', props.size ?? 'md'), props.class)} role="img" aria-label={props.name}>
          <span class={k('initials')} aria-hidden="true">
            {initialsOf(props.name)}
          </span>
        </span>
      }
    >
      <span class={cx(k('root', props.size ?? 'md'), props.class)}>
        <img class={k('image')} src={props.src} alt={props.name} />
      </span>
    </Show>
  );
}

export interface SkeletonProps {
  width?: string;
  height?: string;
  shape?: 'text' | 'rect' | 'circle';
  class?: string;
}

/** A loading placeholder. Hidden from assistive technology: mark the loading region `aria-busy`. */
export function Skeleton(props: SkeletonProps): JSX.Element {
  const k = useKitClass('skeleton');
  return (
    <span
      class={cx(k('root', props.shape ?? 'text'), props.class)}
      aria-hidden="true"
      style={{ width: props.width, height: props.height }}
    />
  );
}

export interface CardProps {
  /** A heading, text or a node. With it the card is a `section` that the heading labels, under a level 2 section head. */
  title?: JSX.Element;
  /** A line under the heading. */
  description?: JSX.Element;
  /** The text of an (i) tooltip after the heading. */
  hint?: string;
  /** A badge after the heading. */
  status?: JSX.Element;
  /** Controls on the right of the heading, for example a range select. */
  actions?: JSX.Element;
  /** A read runs again while the body shows the last answer: the body dims to 60 % under a 2 px bar at the top. */
  refreshing?: boolean;
  class?: string;
  children?: JSX.Element;
}

export function Card(props: CardProps): JSX.Element {
  const k = useKitClass('card');
  const id = createUniqueId();
  return (
    <Show
      when={props.title}
      fallback={
        <div class={cx(k('root', props.refreshing && 'refreshing'), props.class)} aria-busy={props.refreshing ? 'true' : undefined}>
          <Show when={props.refreshing}>
            <div class={k('progress')} aria-hidden="true" />
          </Show>
          <Show when={props.actions}>
            <div class={k('actions')}>{props.actions}</div>
          </Show>
          <div class={k('body')}>{props.children}</div>
        </div>
      }
    >
      <section class={cx(k('root', props.refreshing && 'refreshing'), props.class)} aria-labelledby={`${id}-title`} aria-busy={props.refreshing ? 'true' : undefined}>
        <Show when={props.refreshing}>
          <div class={k('progress')} aria-hidden="true" />
        </Show>
        <SectionHead
          level={2}
          title={props.title}
          description={props.description}
          hint={props.hint}
          status={props.status}
          actions={props.actions}
          titleId={`${id}-title`}
          class={k('header')}
          classes={{ title: k('title'), description: k('description'), actions: k('actions') }}
        />
        <div class={k('body')}>{props.children}</div>
      </section>
    </Show>
  );
}
