/** @jsxImportSource react */
import ChevronRight from 'lucide-react/icons/chevron-right';
import type { HTMLAttributes, ReactNode } from 'react';
import { linkState } from '../../services/link-state.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/list-row.css';

export interface ListRowProps extends Omit<HTMLAttributes<HTMLElement>, 'children' | 'title'> {
  title: ReactNode;
  /** A muted line under the title. */
  description?: ReactNode;
  /** Before the text, such as an icon, an `Avatar` or a picture. */
  lead?: ReactNode;
  /** At the right end, such as a value or a `Badge`. It is part of the row, so it holds no control. */
  end?: ReactNode;
  /** A control of its own beside the row, such as a `Toggle` or an icon button. */
  action?: ReactNode;
  /** Makes the row a link. Without `href` and `onClick` the row is plain text. */
  href?: string | undefined;
  target?: string | undefined;
  rel?: string | undefined;
  /** The chevron of a row that takes a press. Default true. */
  chevron?: boolean | undefined;
  disabled?: boolean | undefined;
}

/** One row of a list: a lead, a title with a description, and an end. With `href` or `onClick` the whole row takes the press. */
export function ListRow({ title, description, lead, end, action, href, target, rel, chevron = true, disabled, className, onClick, ...rest }: ListRowProps): ReactNode {
  const k = useKitClass('list-row');
  const live = href !== undefined || onClick !== undefined;
  const shared = { ...rest, className: k('main', live && 'live') };
  const content = (
    <>
      {lead ? <span className={k('lead')}>{lead}</span> : null}
      <span className={k('copy')}>
        <span className={k('title')}>{title}</span>
        {description ? <span className={k('description')}>{description}</span> : null}
      </span>
      {end ? <span className={k('end')}>{end}</span> : null}
      {live && chevron ? <ChevronRight className={k('chevron')} aria-hidden="true" /> : null}
    </>
  );
  const main = (): ReactNode => {
    if (href !== undefined) {
      return (
        <a {...shared} onClick={disabled ? undefined : onClick} {...linkState({ href, target, rel }, disabled)}>
          {content}
        </a>
      );
    }
    if (onClick === undefined) return <div {...shared}>{content}</div>;
    return (
      <button {...shared} type="button" disabled={disabled} onClick={onClick}>
        {content}
      </button>
    );
  };
  return (
    <div className={cx(k('root'), className)}>
      {main()}
      {action ? <span className={k('action')}>{action}</span> : null}
    </div>
  );
}
