// The funnel chart of the console kit: the first step as a large figure, then one column per later
// step whose shape narrows from the step before. Under 480 px of its own width it runs top to
// bottom. Each step is a button with a tooltip of its count, its shares and its change.
import { Select } from '@launchwrighthq/ui/react';
import { type ReactNode, useId, useState } from 'react';
import { CHART_COLORS } from './chart-colors.mts';
import { Compare, compareSentence } from './chart-compare.tsx';
import { defaultValue, type ValueFormat } from './chart-format.mts';
import { ChartFrame, useT, useWidth } from './chart-frame.tsx';
import { funnelNarrows, funnelSegment, shareText } from './chart-geometry.mts';
import type { Translate } from './i18n.mts';
import { usePreference } from './preferences.mts';
import './css/chart.css';

/** Below this width of its own box, in pixels, the funnel runs top to bottom. */
export const FUNNEL_VERTICAL_BELOW = 480;
/** The height of one segment in the vertical layout, in pixels. */
const ROW_HEIGHT = 64;
/** The last segment's opacity is 1 minus this; the ones between fall evenly. */
const FADE = 0.68;

export interface FunnelStep {
  key: string;
  label: string;
  value: number;
  /** The count of the step in the prior period: a change badge follows the count. */
  prior?: number;
  /** One line at the end of the tooltip, for example how the step counts. */
  hint?: string;
}

export interface FunnelChartProps {
  steps: readonly FunnelStep[];
  label: string;
  formatValue?: ValueFormat;
  /** The height of the shapes in the horizontal layout. Default 160. */
  height?: number;
  loading?: boolean;
  /** The locale of the shares. Default: the reader's. */
  locale?: string;
  /** The comparison in words, given the signed change, as `Compare` takes it. */
  compareSentence?: (change: string) => string;
  emptyText?: string;
}

interface Ctx {
  steps: readonly FunnelStep[];
  fv: ValueFormat;
  t: Translate;
  locale: string | undefined;
  sentence: ((change: string) => string) | undefined;
}

/** The tooltip lines of step `i`: its count, its share of the step before and of the first, its change, its hint. */
function funnelTipLines(ctx: Ctx, i: number): string[] {
  const { steps, fv, t, locale } = ctx;
  const step = steps[i];
  if (step === undefined) return [];
  const lines = [`${step.label}: ${fv(step.value)}`];
  const before = steps[i - 1];
  const first = steps[0];
  const conversion = before === undefined ? null : shareText(step.value, before.value, locale);
  if (before !== undefined && conversion !== null) lines.push(t('console.funnel.conversion', { share: conversion, step: before.label }));
  const ofFirst = i < 2 || first === undefined ? null : shareText(step.value, first.value, locale);
  if (first !== undefined && ofFirst !== null) lines.push(t('console.funnel.ofFirst', { share: ofFirst, step: first.label }));
  const change = step.prior === undefined ? null : compareSentence({ current: step.value, prior: step.prior, ...(ctx.sentence ? { sentence: ctx.sentence } : {}) }, (c) => t('console.compare.sentence', { change: c }));
  if (change !== null) lines.push(change);
  if (step.hint !== undefined) lines.push(step.hint);
  return lines;
}

/** A focusable step and its tooltip, open on hover, focus and a tap, closed on Escape and blur. */
function StepButton({ lines, className, children }: { lines: readonly string[]; className: string; children: ReactNode }): ReactNode {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="lw-console-funnel-tip-root">
      <button
        type="button"
        className={className}
        aria-label={lines.join('. ')}
        aria-describedby={id}
        data-open={open ? 'true' : undefined}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onClick={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
        }}
      >
        {children}
      </button>
      <span id={id} role="tooltip" className="lw-console-funnel-tip" hidden={!open}>
        {lines.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </span>
    </span>
  );
}

function Segment({ from, to, first, width, height, vertical, opacity }: { from: number; to: number; first: number; width: number; height: number; vertical: boolean; opacity: number }): ReactNode {
  return (
    <svg className="lw-console-funnel-shape" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true" style={{ height }}>
      <polygon points={funnelSegment(from, to, first, width, height, { vertical })} fill={CHART_COLORS[0]} fillOpacity={opacity} />
    </svg>
  );
}

/** One step after the first: its label, the segment from the step before, its count and share of the first. */
function Column({ ctx, i, vertical, width, height }: { ctx: Ctx; i: number; vertical: boolean; width: number; height: number }): ReactNode {
  const { steps, fv, locale } = ctx;
  const step = steps[i] as FunnelStep;
  const before = steps[i - 1] as FunnelStep;
  const first = steps[0] as FunnelStep;
  const share = shareText(step.value, first.value, locale);
  const opacity = 1 - ((i - 1) * FADE) / Math.max(1, steps.length - 2);
  const segment = vertical ? (
    <Segment from={before.value} to={step.value} first={first.value} width={Math.max(40, Math.round(width * 0.4))} height={ROW_HEIGHT} vertical opacity={opacity} />
  ) : (
    <Segment from={before.value} to={step.value} first={first.value} width={100} height={height} vertical={false} opacity={opacity} />
  );
  return (
    <li data-step={step.key}>
      <StepButton lines={funnelTipLines(ctx, i)} className="lw-console-funnel-step">
        {vertical ? segment : null}
        <span className="lw-console-funnel-label">{step.label}</span>
        {vertical ? null : segment}
        <span className="lw-console-funnel-count">
          {fv(step.value)}
          {step.prior === undefined ? null : <Compare current={step.value} prior={step.prior} bare />}
        </span>
        {share === null ? null : <span className="lw-console-funnel-share">{share}</span>}
      </StepButton>
    </li>
  );
}

function FirstFigure({ ctx }: { ctx: Ctx }): ReactNode {
  const step = ctx.steps[0] as FunnelStep;
  return (
    <div className="lw-console-funnel-first" data-step={step.key}>
      <StepButton lines={funnelTipLines(ctx, 0)} className="lw-console-funnel-step">
        <span className="lw-console-funnel-figure">{ctx.fv(step.value)}</span>
        {step.prior === undefined ? null : <Compare current={step.value} prior={step.prior} bare />}
        <span className="lw-console-funnel-label">{step.label}</span>
      </StepButton>
    </div>
  );
}

/** The steps, the first as a figure: across the box, or top to bottom when the box is narrow. */
function FunnelBody({ ctx, label, height }: { ctx: Ctx; label: string; height: number }): ReactNode {
  const [ref, measured] = useWidth();
  const vertical = measured > 0 && measured < FUNNEL_VERTICAL_BELOW;
  const columns = ctx.steps.slice(1).map((step, at) => <Column key={step.key} ctx={ctx} i={at + 1} vertical={vertical} width={measured} height={height} />);
  return (
    <figure ref={ref} className="lw-console-funnel" aria-label={label} data-orientation={vertical ? 'vertical' : 'horizontal'}>
      <FirstFigure ctx={ctx} />
      <ol className="lw-console-funnel-steps" aria-label={label} style={vertical ? undefined : { gridTemplateColumns: `repeat(${Math.max(1, ctx.steps.length - 1)}, minmax(0, 1fr))` }}>
        {columns}
      </ol>
    </figure>
  );
}

/**
 * A conversion funnel. A step that counts more than the step before is a data error: the chart
 * says so in an alert and draws no shape. A first step of 0 is the empty state.
 */
export function FunnelChart({ steps, label, formatValue, height, loading, locale, compareSentence: sentence, emptyText }: FunnelChartProps): ReactNode {
  const t = useT();
  const h = height ?? 160;
  if (!funnelNarrows(steps.map((s) => s.value))) {
    return (
      <p className="lw-console-funnel-error" role="alert">
        {t('console.funnel.inconsistent', { label })}
      </p>
    );
  }
  const first = steps[0];
  if (loading || first === undefined || first.value === 0) {
    return <ChartFrame label={label} height={h} loading={loading ?? false} shape="funnel" legendCount={steps.length} empty {...(emptyText === undefined ? {} : { emptyText })} kind="funnel" />;
  }
  return <FunnelBody ctx={{ steps, fv: formatValue ?? defaultValue, t, locale, sentence }} label={label} height={h} />;
}

/** One funnel of a set. */
export interface FunnelOption {
  key: string;
  label: string;
  steps: readonly FunnelStep[];
}

export interface FunnelPickerProps extends Omit<FunnelChartProps, 'steps'> {
  /** The id of the saved choice, unique in the console: lower case letters, digits, `.`, `_` and `-`. */
  id: string;
  /** The funnels in the order of the picker. The first one shows until the operator picks. */
  funnels: readonly FunnelOption[];
}

const isText = (value: unknown): value is string => typeof value === 'string';

/**
 * Several funnels in one card: a picker over the chart of the picked one. The choice is a saved
 * preference of the operator. One funnel has no picker, and a saved funnel that is gone gives the first.
 */
export function FunnelPicker({ id, funnels, label, loading, ...chart }: FunnelPickerProps): ReactNode {
  const t = useT();
  const saved = usePreference(`funnel.${id}`, isText);
  const picked = funnels.find((f) => f.key === saved.value) ?? funnels[0];
  const several = funnels.length > 1 && picked !== undefined;
  const waits = several && !saved.ready;
  return (
    <div className="lw-console-funnel-set">
      {several ? (
        <Select
          labelHidden
          className="lw-console-funnel-pick"
          label={t('console.funnel.pick', { label })}
          options={funnels.map((f) => ({ value: f.key, label: f.label }))}
          value={picked.key}
          disabled={waits}
          onChange={(event) => saved.save(event.target.value)}
        />
      ) : null}
      <FunnelChart {...chart} steps={picked?.steps ?? []} label={several ? `${label}: ${picked.label}` : label} loading={(loading ?? false) || waits} />
    </div>
  );
}
