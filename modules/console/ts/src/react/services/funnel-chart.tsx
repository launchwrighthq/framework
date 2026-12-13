// The funnel chart of the console kit: one slot per step, each narrowing from the step before, and
// under the shape each step's count, its conversion from the step before and its share of the first.
import type { ReactNode } from 'react';
import { funnelNarrows, funnelShapes, shareText } from './chart-geometry.mts';
import { ChartFrame, Compare, defaultValue, useT, type ValueFormat } from './charts.tsx';

const W = 600;

export interface FunnelStep {
  key: string;
  label: string;
  value: number;
  /** The count of the step in the prior period: a change badge follows the count. */
  prior?: number;
  /** One line under the figures, for example how the step counts. */
  hint?: string;
}

export interface FunnelChartProps {
  steps: readonly FunnelStep[];
  label: string;
  formatValue?: ValueFormat;
  /** The height of the shape. Default 160. */
  height?: number;
  loading?: boolean;
  /** The locale of the shares. Default: the reader's. */
  locale?: string;
  /** The comparison in words, given the signed change, as `Compare` takes it. */
  compareSentence?: (change: string) => string;
}

/**
 * A conversion funnel. A step that counts more than the step before is a data error: the chart
 * says so in an alert and draws no shape. A first step of 0 is the empty state.
 */
export function FunnelChart({ steps, label, formatValue, height, loading, locale, compareSentence }: FunnelChartProps): ReactNode {
  const t = useT();
  const fv = formatValue ?? defaultValue;
  const h = height ?? 160;
  if (!funnelNarrows(steps.map((s) => s.value))) {
    return (
      <p className="lw-console-funnel-error" role="alert">
        {t('console.funnel.inconsistent', { label })}
      </p>
    );
  }
  const shapes = funnelShapes(steps, W, h);
  const first = steps[0];
  const lines = steps.map((step, i) => {
    const before = steps[i - 1];
    const conversion = before === undefined ? null : shareText(step.value, before.value, locale);
    const ofFirst = i < 2 || first === undefined ? null : shareText(step.value, first.value, locale);
    return { step, conversion, ofFirst, before };
  });
  const legend = (
    <ol className="lw-console-funnel-steps" aria-label={label} style={{ gridTemplateColumns: `repeat(${Math.max(1, steps.length)}, minmax(0, 1fr))` }}>
      {lines.map(({ step, conversion, ofFirst, before }) => (
        <li key={step.key} data-step={step.key}>
          <span className="lw-console-funnel-label">{step.label}</span>
          <span className="lw-console-funnel-count">
            {fv(step.value)}
            {step.prior === undefined ? null : <Compare current={step.value} prior={step.prior} {...(compareSentence ? { sentence: compareSentence } : {})} />}
          </span>
          {conversion !== null && before !== undefined ? (
            <span className="lw-console-funnel-share" data-share="conversion">
              {t('console.funnel.conversion', { share: conversion, step: before.label })}
            </span>
          ) : null}
          {ofFirst !== null && first !== undefined ? (
            <span className="lw-console-funnel-share" data-share="first">
              {t('console.funnel.ofFirst', { share: ofFirst, step: first.label })}
            </span>
          ) : null}
          {step.hint === undefined ? null : <span className="lw-console-funnel-hint">{step.hint}</span>}
        </li>
      ))}
    </ol>
  );
  const empty = first === undefined || first.value === 0;
  return (
    <ChartFrame label={label} height={h} loading={loading ?? false} shape="funnel" legendCount={steps.length} empty={empty} legend={loading || empty ? undefined : legend} kind="funnel">
      <svg viewBox={`0 0 ${W} ${h}`} preserveAspectRatio="none" aria-hidden="true">
        {shapes.map((shape, i) => (
          <polygon key={shape.key} points={shape.points} data-step={shape.key} fill="var(--lw-console-chart-1)" fillOpacity={1 - (0.6 * i) / Math.max(1, shapes.length - 1)}>
            <title>{`${steps[i]?.label ?? shape.key}: ${fv(shape.value)}`}</title>
          </polygon>
        ))}
      </svg>
    </ChartFrame>
  );
}
