/** @jsxImportSource solid-js */
// Where am I and where can I go: Breadcrumb, Pager and Stepper of the Solid kit.
import Check from 'lucide-solid/icons/check';
import ChevronLeft from 'lucide-solid/icons/chevron-left';
import ChevronRight from 'lucide-solid/icons/chevron-right';
import { For, Show, type JSX } from 'solid-js';
import { pageWindow } from '../../services/kit-rules.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/wayfinding.css';

export interface Crumb {
  label: JSX.Element;
  /** The link of the crumb. The last crumb is the current page and has no link. */
  href?: string;
}

export interface BreadcrumbProps {
  items: readonly Crumb[];
  /** The name of the navigation landmark. Default "Breadcrumb". */
  label?: string;
  /** Renders a link. Default: an `a` element. Pass the router link of the app. */
  renderLink?: (href: string, label: JSX.Element) => JSX.Element;
  class?: string;
}

/** A trail of links to the parents of the page. The last item is `aria-current="page"`. */
export function Breadcrumb(props: BreadcrumbProps): JSX.Element {
  const k = useKitClass('breadcrumb');
  const link = (href: string, text: JSX.Element): JSX.Element => (props.renderLink ? props.renderLink(href, text) : <a href={href}>{text}</a>);
  return (
    <nav aria-label={props.label ?? 'Breadcrumb'} class={cx(k('root'), props.class)}>
      <ol class={k('list')}>
        <For each={props.items}>
          {(item, i) => {
            const last = () => i() === props.items.length - 1;
            return (
              <li class={k('item')}>
                <Show when={i() > 0}>
                  <ChevronRight class={k('separator')} aria-hidden="true" />
                </Show>
                {last() || item.href === undefined ? (
                  <span class={k('current')} aria-current={last() ? 'page' : undefined}>
                    {item.label}
                  </span>
                ) : (
                  link(item.href, item.label)
                )}
              </li>
            );
          }}
        </For>
      </ol>
    </nav>
  );
}

export interface PagerProps {
  page: number;
  pages: number;
  onChange: (page: number) => void;
  /** The name of the navigation landmark. */
  label: string;
  previousLabel?: string;
  nextLabel?: string;
  /** The accessible name of a page button. `{page}` is the number. Default "Page {page}". */
  pageLabel?: string;
  class?: string;
}

/** Page numbers with the first, the last and the neighbours of the current page, and previous and next. */
export function Pager(props: PagerProps): JSX.Element {
  const k = useKitClass('pager');
  const name = (p: number): string => (props.pageLabel ?? 'Page {page}').replace('{page}', String(p));
  return (
    <nav aria-label={props.label} class={cx(k('root'), props.class)}>
      <button type="button" class={k('item')} disabled={props.page <= 1} onClick={() => props.onChange(props.page - 1)}>
        <ChevronLeft aria-hidden="true" />
        {props.previousLabel ?? 'Previous'}
      </button>
      <For each={pageWindow(props.page, props.pages)}>
        {(entry) =>
          entry === 'gap' ? (
            <span class={k('gap')} aria-hidden="true">
              …
            </span>
          ) : (
            <button
              type="button"
              class={k('item', entry === props.page && 'current')}
              aria-label={name(entry)}
              aria-current={entry === props.page ? 'page' : undefined}
              onClick={() => props.onChange(entry)}
            >
              {entry}
            </button>
          )
        }
      </For>
      <button type="button" class={k('item')} disabled={props.page >= props.pages} onClick={() => props.onChange(props.page + 1)}>
        {props.nextLabel ?? 'Next'}
        <ChevronRight aria-hidden="true" />
      </button>
    </nav>
  );
}

export interface StepperProps {
  steps: readonly JSX.Element[];
  /** The index of the current step, from 0. */
  current: number;
  label: string;
  class?: string;
}

/** The steps of a flow. Done steps are marked, and the current step is `aria-current="step"`. */
export function Stepper(props: StepperProps): JSX.Element {
  const k = useKitClass('stepper');
  return (
    <ol aria-label={props.label} class={cx(k('root'), props.class)}>
      <For each={props.steps}>
        {(step, i) => (
          <li class={k('step', i() < props.current && 'done', i() === props.current && 'current')} aria-current={i() === props.current ? 'step' : undefined}>
            <span class={k('index')} aria-hidden="true">
              <Show when={i() < props.current} fallback={i() + 1}>
                <Check />
              </Show>
            </span>
            <span class={k('label')}>{step}</span>
          </li>
        )}
      </For>
    </ol>
  );
}
