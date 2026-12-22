// Compare: the signed change of a figure against the prior period, with a trend icon. The whole
// sentence is its accessible name and its tooltip, on hover, on focus and on a tap.
import { Tooltip } from '@launchwrighthq/ui/react';
import TrendingDown from 'lucide-react/icons/trending-down';
import TrendingUp from 'lucide-react/icons/trending-up';
import type { ReactNode } from 'react';
import { useT } from './chart-frame.tsx';
import { changeOf } from './chart-geometry.mts';
import './css/chart.css';

export interface CompareProps {
  current: number;
  prior: number;
  /** The whole comparison in words, given the signed change, for example "+12.5% against the prior 7 days". */
  sentence?: (change: string) => string;
  /** A rise is bad news, for example refunds: up shows as bad. */
  inverse?: boolean;
  /** Both figures are shares (0 to 1): the change is in percentage points. */
  points?: boolean;
  /** The icon and the change only, with no button and no tooltip, for a host that is a button itself. */
  bare?: boolean;
}

/** The sentence of a comparison, or null when it shows nothing: a prior of 0, or a change that reads 0.0%. */
export function compareSentence({ current, prior, sentence, points }: CompareProps, fallback: (change: string) => string): string | null {
  const change = changeOf(current, prior, { points: points ?? false });
  return change === null ? null : (sentence ?? fallback)(change.text);
}

/** The signed change against a prior figure, with a trend icon. Nothing against a prior of 0 or for no change. */
export function Compare({ current, prior, sentence, inverse, points, bare }: CompareProps): ReactNode {
  const t = useT();
  const change = changeOf(current, prior, { points: points ?? false });
  if (change === null) return null;
  const good = (change.trend === 'up') !== (inverse ?? false);
  const words = sentence ? sentence(change.text) : t('console.compare.sentence', { change: change.text });
  const Trend = change.trend === 'up' ? TrendingUp : TrendingDown;
  const marks = (
    <>
      <Trend className="lw-console-compare-icon" aria-hidden="true" />
      <span aria-hidden="true">{change.text}</span>
    </>
  );
  const data = { 'data-trend': change.trend, 'data-good': good ? 'true' : 'false' };
  if (bare) {
    return (
      <span className="lw-console-compare" {...data} data-bare="true">
        {marks}
      </span>
    );
  }
  return (
    <Tooltip content={words}>
      {(trigger) => (
        <button type="button" className="lw-console-compare" {...data} {...trigger} aria-label={words} onClick={trigger.onFocus}>
          {marks}
        </button>
      )}
    </Tooltip>
  );
}
