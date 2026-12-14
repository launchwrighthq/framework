// The board of the status app: one line per probe with its last reading and the age of it.
import { type ProbeFloors, type ProbeLevel, worse } from '../../services/levels.mts';
import { formatMoney } from '../../services/money.mts';
import type { ProbeState } from './states.mts';
import { escapeHtml } from './telegram.mts';

/** Telegram refuses a message text longer than this. */
export const TELEGRAM_TEXT_LIMIT = 4096;

/** One probe on the board. `state` is undefined before the first reading. */
export interface BoardRow {
  name: string;
  state: ProbeState | undefined;
  floors: ProbeFloors;
}

/** The mark of a probe: `OK`, `INFO`, `LOW` (a balance warning), `WARN`, `FAIL` or `WAIT` (not read yet). */
export type BoardMark = 'OK' | 'INFO' | 'LOW' | 'WARN' | 'FAIL' | 'WAIT';

const levelOf = (s: ProbeState): ProbeLevel => worse(s.balance, s.read);

export function boardMark(s: ProbeState | undefined): BoardMark {
  if (s === undefined) return 'WAIT';
  const level = levelOf(s);
  if (level === 'critical') return 'FAIL';
  if (level === 'warning') return s.balance === 'warning' ? 'LOW' : 'WARN';
  return level === 'info' ? 'INFO' : 'OK';
}

/** `12 min` below two hours, else `3 h`. */
export function ageText(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  return min < 120 ? `${min} min` : `${Math.floor(min / 60)} h`;
}

/** One line: mark, name, then the detail, the balance, the floor it is under, the quota and the age. */
export function supplierLine(row: BoardRow, now: Date): string {
  const s = row.state;
  if (s === undefined) return `<b>WAIT</b> ${escapeHtml(row.name)}: not read yet`;
  const r = s.reading;
  const parts: string[] = [];
  if (!r.ok || r.error !== undefined) parts.push(r.detail);
  if (r.balance) parts.push(`balance ${formatMoney(r.balance)}`);
  const floor = s.balance === 'critical' ? row.floors.criticalBelow : row.floors.warnBelow;
  if (s.balance !== 'ok' && r.balance && floor !== undefined) parts.push(`below ${floor} ${r.balance.currency}`);
  if (r.quota) parts.push(`quota ${r.quota.used}/${r.quota.limit} ${r.quota.unit}`);
  if (parts.length === 0) parts.push('ok');
  parts.push(`${ageText(now.getTime() - s.lastReadAt)} old`);
  return `<b>${boardMark(s)}</b> ${escapeHtml(row.name)}: ${escapeHtml(parts.join(', '))}`;
}

const utc = (d: Date): string => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** The overall line: OK, or the mark of the worst probe and the count that needs attention. */
function overallLine(rows: BoardRow[]): string {
  if (rows.length === 0) return 'Overall: no status probes configured';
  const bad = rows.filter((r) => boardMark(r.state) !== 'OK');
  if (bad.length === 0) return `Overall: OK, all ${rows.length} suppliers ok`;
  const read = bad.flatMap((r) => (r.state ? [r.state] : []));
  const worst = read.reduce<ProbeState | undefined>((w, s) => (w === undefined || worse(levelOf(w), levelOf(s)) !== levelOf(w) ? s : w), undefined);
  return `Overall: ${boardMark(worst)}, ${bad.length} of ${rows.length} suppliers need attention`;
}

/**
 * The board in Telegram HTML: the title, one line per probe, an overall line and the time. Every
 * value is escaped. A text over the Telegram limit drops probe lines from the end and says how
 * many it dropped.
 */
export function renderStatus(title: string, rows: BoardRow[], now: Date): string {
  const lines = rows.map((r) => supplierLine(r, now));
  const head = `<b>${escapeHtml(title)}</b>`;
  const tail = [`<b>${overallLine(rows)}</b>`, `<i>Updated ${utc(now)}</i>`];
  const text = (shown: string[], dropped: number): string =>
    [head, ...shown, ...(dropped > 0 ? [`and ${dropped} more suppliers`] : []), ...tail].join('\n');
  let shown = lines;
  while (shown.length > 0 && text(shown, lines.length - shown.length).length > TELEGRAM_TEXT_LIMIT) shown = shown.slice(0, -1);
  return text(shown, lines.length - shown.length);
}
