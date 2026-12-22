/** @jsxImportSource react */
// Where am I and where can I go: Breadcrumb, Pager and Stepper of the React kit.
import type { ReactNode } from 'react';
import Check from 'lucide-react/icons/check';
import ChevronLeft from 'lucide-react/icons/chevron-left';
import ChevronRight from 'lucide-react/icons/chevron-right';
import { pageWindow } from '../../services/kit-rules.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/wayfinding.css';

export interface Crumb {
  label: ReactNode;
  /** The link of the crumb. The last crumb is the current page and has no link. */
  href?: string;
}

export interface BreadcrumbProps {
  items: readonly Crumb[];
  /** The name of the navigation landmark. Default "Breadcrumb". */
  label?: string;
  /** Renders a link. Default: an `a` element. Pass the router link of the app. */
  renderLink?: (href: string, label: ReactNode) => ReactNode;
  className?: string;
}

/** A trail of links to the parents of the page. The last item is `aria-current="page"`. */
export function Breadcrumb({ items, label, renderLink, className }: BreadcrumbProps): ReactNode {
  const k = useKitClass('breadcrumb');
  const link = renderLink ?? ((href: string, text: ReactNode) => <a href={href}>{text}</a>);
  return (
    <nav aria-label={label ?? 'Breadcrumb'} className={cx(k('root'), className)}>
      <ol className={k('list')}>
        {items.map((item, i) => {
          const last = i === items.length - 1;
          return (
            <li key={i} className={k('item')}>
              {i > 0 ? <ChevronRight className={k('separator')} aria-hidden="true" /> : null}
              {last || item.href === undefined ? (
                <span className={k('current')} aria-current={last ? 'page' : undefined}>
                  {item.label}
                </span>
              ) : (
                link(item.href, item.label)
              )}
            </li>
          );
        })}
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
  className?: string;
}

/** Page numbers with the first, the last and the neighbours of the current page, and previous and next. */
export function Pager({ page, pages, onChange, label, previousLabel, nextLabel, pageLabel, className }: PagerProps): ReactNode {
  const k = useKitClass('pager');
  const name = (p: number): string => (pageLabel ?? 'Page {page}').replace('{page}', String(p));
  return (
    <nav aria-label={label} className={cx(k('root'), className)}>
      <button type="button" className={k('item')} disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft aria-hidden="true" />
        {previousLabel ?? 'Previous'}
      </button>
      {pageWindow(page, pages).map((entry, i) =>
        entry === 'gap' ? (
          <span key={`gap-${i}`} className={k('gap')} aria-hidden="true">
            …
          </span>
        ) : (
          <button
            key={entry}
            type="button"
            className={k('item', entry === page && 'current')}
            aria-label={name(entry)}
            aria-current={entry === page ? 'page' : undefined}
            onClick={() => onChange(entry)}
          >
            {entry}
          </button>
        ),
      )}
      <button type="button" className={k('item')} disabled={page >= pages} onClick={() => onChange(page + 1)}>
        {nextLabel ?? 'Next'}
        <ChevronRight aria-hidden="true" />
      </button>
    </nav>
  );
}

export interface StepperProps {
  steps: readonly ReactNode[];
  /** The index of the current step, from 0. */
  current: number;
  label: string;
  className?: string;
}

/** The steps of a flow. Done steps are marked, and the current step is `aria-current="step"`. */
export function Stepper({ steps, current, label, className }: StepperProps): ReactNode {
  const k = useKitClass('stepper');
  return (
    <ol aria-label={label} className={cx(k('root'), className)}>
      {steps.map((step, i) => (
        <li key={i} className={k('step', i < current && 'done', i === current && 'current')} aria-current={i === current ? 'step' : undefined}>
          <span className={k('index')} aria-hidden="true">
            {i < current ? <Check /> : i + 1}
          </span>
          <span className={k('label')}>{step}</span>
        </li>
      ))}
    </ol>
  );
}
