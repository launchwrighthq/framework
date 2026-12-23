/** @jsxImportSource solid-js */
import ChevronRight from 'lucide-solid/icons/chevron-right';
import { type JSX, Match, Show, splitProps, Switch } from 'solid-js';
import { linkState } from '../../services/link-state.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/list-row.css';

export interface ListRowProps extends Omit<JSX.HTMLAttributes<HTMLElement>, 'children' | 'title'> {
  title: JSX.Element;
  /** A muted line under the title. */
  description?: JSX.Element;
  /** Before the text, such as an icon, an `Avatar` or a picture. */
  lead?: JSX.Element;
  /** At the right end, such as a value or a `Badge`. It is part of the row, so it holds no control. */
  end?: JSX.Element;
  /** A control of its own beside the row, such as a `Toggle` or an icon button. */
  action?: JSX.Element;
  /** Makes the row a link. Without `href` and `onClick` the row is plain text. */
  href?: string | undefined;
  target?: string | undefined;
  rel?: string | undefined;
  /** The chevron of a row that takes a press. Default true. */
  chevron?: boolean | undefined;
  disabled?: boolean | undefined;
}

/** One row of a list: a lead, a title with a description, and an end. With `href` or `onClick` the whole row takes the press. */
export function ListRow(props: ListRowProps): JSX.Element {
  const k = useKitClass('list-row');
  const [local, rest] = splitProps(props, ['title', 'description', 'lead', 'end', 'action', 'href', 'target', 'rel', 'chevron', 'disabled', 'class', 'onClick']);
  const live = (): boolean => local.href !== undefined || local.onClick !== undefined;
  const classes = (): string => k('main', live() && 'live');
  const content = (): JSX.Element => (
    <>
      <Show when={local.lead}>{(lead) => <span class={k('lead')}>{lead()}</span>}</Show>
      <span class={k('copy')}>
        <span class={k('title')}>{local.title}</span>
        <Show when={local.description}>{(description) => <span class={k('description')}>{description()}</span>}</Show>
      </span>
      <Show when={local.end}>{(end) => <span class={k('end')}>{end()}</span>}</Show>
      <Show when={live() && local.chevron !== false}>
        <ChevronRight class={k('chevron')} aria-hidden="true" />
      </Show>
    </>
  );
  return (
    <div class={cx(k('root'), local.class)}>
      <Switch
        fallback={
          <div {...(rest as JSX.HTMLAttributes<HTMLDivElement>)} class={classes()}>
            {content()}
          </div>
        }
      >
        <Match when={local.href}>
          {(href) => (
            <a
              {...(rest as JSX.AnchorHTMLAttributes<HTMLAnchorElement>)}
              {...linkState({ href: href(), target: local.target, rel: local.rel }, local.disabled)}
              class={classes()}
              onClick={local.disabled ? undefined : local.onClick}
            >
              {content()}
            </a>
          )}
        </Match>
        <Match when={local.onClick}>
          <button {...(rest as JSX.ButtonHTMLAttributes<HTMLButtonElement>)} type="button" class={classes()} disabled={local.disabled} onClick={local.onClick}>
            {content()}
          </button>
        </Match>
      </Switch>
      <Show when={local.action}>{(action) => <span class={k('action')}>{action()}</span>}</Show>
    </div>
  );
}
