// The status message, the supplier states and the state changes of the status app.
import { formatMoney, toMajor } from '../../services/money.mts';
import type { StatusResult } from '../../services/monitor.mts';
import type { SupplierState } from '../schema.mts';
import { escapeHtml } from './telegram.mts';

/** Telegram refuses a message text longer than this. */
export const TELEGRAM_TEXT_LIMIT = 4096;

/**
 * The state of a supplier from its result. `low` needs a threshold and a balance. A result without
 * a balance (the probe failed) keeps the `low` of `before`, so a failed probe is no balance change.
 */
export function stateOf(r: StatusResult, threshold: number | undefined, before?: SupplierState): SupplierState {
  if (threshold === undefined) return { ok: r.ok, low: false };
  return { ok: r.ok, low: r.balance === undefined ? (before?.low ?? false) : toMajor(r.balance) < threshold };
}

/** One state change of one supplier. `kind` names what changed, `to` the new state. */
export interface StateChange {
  supplier: string;
  kind: 'probe' | 'balance';
  to: 'ok' | 'fail' | 'low';
}

/** A supplier with no earlier state counts as ok and not low, so a first run alerts only on a fault. */
const START: SupplierState = { ok: true, low: false };

/** The changes from `before` to `after`, in supplier order: the probe first, then the balance. */
export function changes(before: Record<string, SupplierState>, after: Record<string, SupplierState>): StateChange[] {
  const out: StateChange[] = [];
  for (const [supplier, now] of Object.entries(after)) {
    const was = before[supplier] ?? START;
    if (was.ok !== now.ok) out.push({ supplier, kind: 'probe', to: now.ok ? 'ok' : 'fail' });
    if (was.low !== now.low) out.push({ supplier, kind: 'balance', to: now.low ? 'low' : 'ok' });
  }
  return out;
}

/** The dedupe key of a change: one alert per supplier, kind and state per window. */
export const changeKey = (c: StateChange): string => `${c.supplier}.${c.kind}.${c.to}`;

const mark = (s: SupplierState): string => (!s.ok ? 'FAIL' : s.low ? 'LOW' : 'OK');

/** One line per supplier: mark, name, then the detail, the balance and the quota with its unit. */
export function supplierLine(r: StatusResult, s: SupplierState, threshold: number | undefined): string {
  const parts: string[] = [];
  if (!r.ok) parts.push(r.detail);
  if (r.balance) parts.push(`balance ${formatMoney(r.balance)}`);
  if (s.low && r.balance && threshold !== undefined) parts.push(`below ${threshold} ${r.balance.currency}`);
  if (r.quota) parts.push(`quota ${r.quota.used}/${r.quota.limit} ${r.quota.unit}`);
  if (parts.length === 0) parts.push('ok');
  return `<b>${mark(s)}</b> ${escapeHtml(r.supplier)}: ${escapeHtml(parts.join(', '))}`;
}

const utc = (d: Date): string => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/**
 * The status message in Telegram HTML: the title, one line per supplier, an overall line and the
 * time. Every value is escaped. A text over the Telegram limit drops supplier lines from the end
 * and says how many it dropped.
 */
export function renderStatus(
  title: string,
  results: StatusResult[],
  states: Record<string, SupplierState>,
  thresholds: Record<string, number>,
  now: Date,
): string {
  const lines = results.map((r) => supplierLine(r, states[r.supplier] ?? START, thresholds[r.supplier]));
  const bad = results.filter((r) => mark(states[r.supplier] ?? START) !== 'OK').length;
  const overall =
    results.length === 0
      ? 'Overall: no status probes configured'
      : bad === 0
        ? `Overall: OK, all ${results.length} suppliers ok`
        : `Overall: FAIL, ${bad} of ${results.length} suppliers need attention`;
  const head = `<b>${escapeHtml(title)}</b>`;
  const tail = [`<b>${overall}</b>`, `<i>Updated ${utc(now)}</i>`];
  const text = (shown: string[], dropped: number): string =>
    [head, ...shown, ...(dropped > 0 ? [`and ${dropped} more suppliers`] : []), ...tail].join('\n');
  let shown = lines;
  while (shown.length > 0 && text(shown, lines.length - shown.length).length > TELEGRAM_TEXT_LIMIT) shown = shown.slice(0, -1);
  return text(shown, lines.length - shown.length);
}

/** One alert: its mark (`FAIL`, `LOW`, `OK`) and its plain text. */
export interface AlertText {
  mark: 'FAIL' | 'LOW' | 'OK';
  text: string;
}

/** The alert of one change, as plain text. */
export function alertText(c: StateChange, r: StatusResult | undefined, threshold: number | undefined): AlertText {
  const balance = r?.balance ? ` (balance ${formatMoney(r.balance)})` : '';
  const floor = threshold === undefined ? '' : ` ${threshold}`;
  if (c.kind === 'probe' && c.to === 'fail') return { mark: 'FAIL', text: `${c.supplier}: ${r?.detail ?? 'needs attention'}` };
  if (c.kind === 'probe') return { mark: 'OK', text: `${c.supplier} is ok again${balance}` };
  if (c.to === 'low') return { mark: 'LOW', text: `${c.supplier}: balance below${floor}${balance}` };
  return { mark: 'OK', text: `${c.supplier}: balance back above${floor}${balance}` };
}

/** The alert message in Telegram HTML. */
export const renderAlert = (a: AlertText): string => `<b>${a.mark}</b> ${escapeHtml(a.text)}`;
