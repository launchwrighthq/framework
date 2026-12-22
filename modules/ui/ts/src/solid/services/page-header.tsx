/** @jsxImportSource solid-js */
import { Show, type JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/page-header.css';

export interface PageHeaderProps {
  title: JSX.Element;
  /** A badge or a small control after the title, outside the heading. */
  titleAdornment?: JSX.Element;
  description?: JSX.Element;
  /** A breadcrumb above the title. */
  breadcrumb?: JSX.Element;
  /** Controls on the right, for example the main action of the page. */
  actions?: JSX.Element;
  /** The page reads its data again: a thin bar runs over the header, and the header keeps its place. */
  loading?: boolean | undefined;
  /** The name of the bar for assistive technology. Default `Loading`. */
  loadingLabel?: string | undefined;
  class?: string;
}

/** The top of a page: the `h1`, a line under it and the actions of the page. */
export function PageHeader(props: PageHeaderProps): JSX.Element {
  const k = useKitClass('page-header');
  return (
    <header class={cx(k('root'), props.class)} aria-busy={props.loading ? 'true' : undefined}>
      <Show when={props.loading}>
        <div class={k('progress')} role="progressbar" aria-label={props.loadingLabel ?? 'Loading'} />
      </Show>
      <div class={k('titles')}>
        {props.breadcrumb}
        <div class={k('heading')}>
          <h1 class={k('title')}>{props.title}</h1>
          {props.titleAdornment}
        </div>
        <Show when={props.description}>
          <p class={k('description')}>{props.description}</p>
        </Show>
      </div>
      <Show when={props.actions}>
        <div class={k('actions')}>{props.actions}</div>
      </Show>
    </header>
  );
}
