import type { ReactNode } from 'react';
import { formatMetric, metricLabel } from '../format.mts';
import { metricNames, type VariantMetrics } from './metric-names.mts';

export interface MetricTableProps {
  variants: readonly string[];
  metrics: VariantMetrics;
  /** Variants to mark, such as the pick. */
  marked?: readonly string[];
  /** The metric order. The default is the order in which each metric first appears. */
  names?: readonly string[];
  /** `rows` gives one row per variant. The default gives one column per variant. */
  layout?: 'columns' | 'rows';
  /** The text that names a variant. The default is its id. */
  label?: (variant: string) => string;
}

const markClass = (marked: readonly string[], variant: string): string | undefined => (marked.includes(variant) ? 'lab-marked' : undefined);

/** The metrics of each variant, with one column per variant, or one row per variant. */
export function MetricTable({ variants, metrics, marked = [], names, layout = 'columns', label = (v) => v }: MetricTableProps): ReactNode {
  const order = names ?? metricNames(variants, metrics);
  const cell = (variant: string, name: string): ReactNode => (
    <td key={`${variant}:${name}`} className="lab-num">
      {formatMetric(name, metrics[variant]?.[name])}
    </td>
  );
  const head =
    layout === 'rows'
      ? [
          <th key="" scope="col">Variant</th>,
          ...order.map((name) => <th key={name} scope="col">{metricLabel(name)}</th>),
        ]
      : [
          <th key="" scope="col">Metric</th>,
          ...variants.map((v) => <th key={v} scope="col" className={markClass(marked, v)}>{label(v)}</th>),
        ];
  const body =
    layout === 'rows'
      ? variants.map((v) => (
          <tr key={v}>
            <th scope="row" className={markClass(marked, v)}>{label(v)}</th>
            {order.map((name) => cell(v, name))}
          </tr>
        ))
      : order.map((name) => (
          <tr key={name}>
            <th scope="row">{metricLabel(name)}</th>
            {variants.map((v) => cell(v, name))}
          </tr>
        ));
  return (
    <div className="lab-scroll-x">
      <table className="lab-table lab-metric-table">
        <thead>
          <tr>{head}</tr>
        </thead>
        <tbody>{body}</tbody>
      </table>
    </div>
  );
}
