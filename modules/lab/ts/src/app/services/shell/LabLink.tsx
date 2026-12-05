import type { MouseEvent, ReactNode } from 'react';
import { useLab } from '../context.mts';
import { labHref } from '../location.mts';

export interface LabLinkProps {
  /** The experiment, or null for the home. */
  slug: string | null;
  className?: string;
  current?: boolean;
  children: ReactNode;
}

/** A link inside the app: a plain click changes the view without a page load. */
export function LabLink({ slug, className, current, children }: LabLinkProps): ReactNode {
  const { location } = useLab();
  const onClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    location.go(slug);
  };
  return (
    <a href={labHref(slug)} className={className} aria-current={current ? 'page' : undefined} onClick={onClick}>
      {children}
    </a>
  );
}
