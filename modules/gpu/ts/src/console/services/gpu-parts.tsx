/** @jsxImportSource react */
// The small parts of the GPU page: a use bar, and a spend or a GPU count against its limit.
import type { ReactNode } from 'react';
import { moneyText } from '../../services/money-text.mts';
import type { FleetState, LimitRow } from '../../services/state.mts';
import { isNear, mainCurrency, shortMoney } from './gpu-text.mts';

export type BarTone = 'normal' | 'warning' | 'error';

/** The used part of a limit. */
export function Bar({ label, used, most, tone }: { label: string; used: number; most: number; tone: BarTone }): ReactNode {
  const percent = most > 0 ? Math.min(100, (used / most) * 100) : 100;
  return (
    <span className="lw-gpu-bar" data-tone={tone} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}>
      <span style={{ width: `${percent}%` }} />
    </span>
  );
}

/** The currencies that a limit row shows: the ones with spend or a limit, else the main one. */
export function currenciesOf(state: FleetState, limit: LimitRow): string[] {
  const used = [...Object.keys(limit.daily ?? {}), ...Object.keys(limit.spent).filter((currency) => limit.spent[currency] !== 0)];
  return used.length === 0 ? [mainCurrency(state)] : [...new Set(used)];
}

export function spendTone(state: FleetState, limit: LimitRow): BarTone {
  if (limit.reached === 'daily') return 'error';
  return isNear(state, limit) ? 'warning' : 'normal';
}

/** The spend of today, with a bar for each currency that has a limit. */
export function SpendCell({ state, limit }: { state: FleetState; limit: LimitRow }): ReactNode {
  return (
    <div className="lw-gpu-use">
      {currenciesOf(state, limit).map((currency) => {
        const spent = limit.spent[currency] ?? 0;
        const most = limit.daily?.[currency];
        return (
          <div key={currency} className="lw-gpu-use-line">
            <span>
              {moneyText(spent, currency)} <span className="lw-gpu-muted">{most === undefined ? 'no daily limit' : `of ${shortMoney(most, currency)}`}</span>
            </span>
            {most === undefined ? null : <Bar label={`${limit.name} spend today`} used={spent} most={most} tone={spendTone(state, limit)} />}
          </div>
        );
      })}
    </div>
  );
}

/** The GPUs in use, with a bar when a limit exists. */
export function GpuCell({ limit }: { limit: LimitRow }): ReactNode {
  return (
    <div className="lw-gpu-use lw-gpu-use-line">
      <span>
        {limit.gpus} <span className="lw-gpu-muted">{limit.maxGpus === null ? 'no limit' : `of ${limit.maxGpus}`}</span>
      </span>
      {limit.maxGpus === null ? null : <Bar label={`${limit.name} GPUs`} used={limit.gpus} most={limit.maxGpus} tone="normal" />}
    </div>
  );
}

/** A main line over a muted one. */
export function TwoLines({ main, sub }: { main: ReactNode; sub: ReactNode }): ReactNode {
  return (
    <div className="lw-gpu-lines">
      <span>{main}</span>
      {sub === null || sub === '' ? null : <span className="lw-gpu-muted">{sub}</span>}
    </div>
  );
}
