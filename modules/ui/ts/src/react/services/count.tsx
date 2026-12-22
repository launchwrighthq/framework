/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { formatCount } from '../../services/kit-rules.mts';
import { Badge } from './badge.tsx';
import { cx, useKitClass } from './context.tsx';
import { useLocale } from './facts.tsx';
import { Skeleton } from './skeleton.tsx';
import '../../services/kit-css/count.css';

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
