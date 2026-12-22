/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/page-header.css';

export interface PageHeaderProps {
  title: ReactNode;
  /** A badge or a small control after the title, outside the heading. */
  titleAdornment?: ReactNode;
  description?: ReactNode;
  /** A breadcrumb above the title. */
  breadcrumb?: ReactNode;
  /** Controls on the right, for example the main action of the page. */
  actions?: ReactNode;
  /** The page reads its data again: a thin bar runs over the header, and the header keeps its place. */
  loading?: boolean | undefined;
  /** The name of the bar for assistive technology. Default `Loading`. */
  loadingLabel?: string | undefined;
  className?: string;
}

/** The top of a page: the `h1`, a line under it and the actions of the page. */
export function PageHeader({ title, titleAdornment, description, breadcrumb, actions, loading, loadingLabel, className }: PageHeaderProps): ReactNode {
  const k = useKitClass('page-header');
  return (
    <header className={cx(k('root'), className)} aria-busy={loading ? 'true' : undefined}>
      {loading ? <div className={k('progress')} role="progressbar" aria-label={loadingLabel ?? 'Loading'} /> : null}
      <div className={k('titles')}>
        {breadcrumb}
        <div className={k('heading')}>
          <h1 className={k('title')}>{title}</h1>
          {titleAdornment}
        </div>
        {description ? <p className={k('description')}>{description}</p> : null}
      </div>
      {actions ? <div className={k('actions')}>{actions}</div> : null}
    </header>
  );
}
