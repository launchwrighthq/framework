// The board of the status app: a line of counts, one line per probe with its last reading, and
// one line for the uptime targets.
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

const MARK_EMOJI: Readonly<Record<BoardMark, string>> = { FAIL: '🔴', LOW: '🟠', WARN: '🟠', INFO: '🔵', OK: '🟢', WAIT: '⚪' };
const MARK_WORD: Readonly<Record<BoardMark, string>> = { FAIL: 'failing', LOW: 'low', WARN: 'warning', INFO: 'info', OK: 'ok', WAIT: 'waiting' };
/** The board order: the probes that need attention first. */
const MARK_ORDER: readonly BoardMark[] = ['FAIL', 'LOW', 'WARN', 'INFO', 'OK', 'WAIT'];

/** The reading of a probe: the detail of a fault, the balance, the floor it is under and the quota. */
function readingText(row: BoardRow, s: ProbeState): string {
  const r = s.reading;
  const parts: string[] = [];
  if (!r.ok || r.error !== undefined) parts.push(r.detail);
  if (r.balance) parts.push(formatMoney(r.balance));
  const floor = s.balance === 'critical' ? row.floors.criticalBelow : row.floors.warnBelow;
  if (s.balance !== 'ok' && r.balance && floor !== undefined) parts.push(`floor ${floor} ${r.balance.currency}`);
  if (r.quota) parts.push(`quota ${r.quota.used}/${r.quota.limit} ${r.quota.unit}`);
  if (parts.length === 0) parts.push(r.detail.trim() === '' ? 'ok' : r.detail);
  return parts.join(', ');
}

/** One line: the emoji, the name (bold when it needs attention) and the reading. */
export function supplierLine(row: BoardRow): string {
  const mark = boardMark(row.state);
  const name = mark === 'OK' || mark === 'WAIT' ? escapeHtml(row.name) : `<b>${escapeHtml(row.name)}</b>`;
  const reading = row.state === undefined ? 'not read yet' : readingText(row, row.state);
  return `${MARK_EMOJI[mark]} ${name}  ${escapeHtml(reading)}`;
}

/** `🔴 1 failing, 🟠 1 low, 🟢 3 ok`: the count of each mark that the board holds. */
function countsLine(marks: readonly BoardMark[]): string {
  return MARK_ORDER.flatMap((m) => {
    const n = marks.filter((x) => x === m).length;
    return n === 0 ? [] : [`${MARK_EMOJI[m]} ${n} ${MARK_WORD[m]}`];
  }).join(', ');
}

/** `Updated 14:30 UTC, readings 2 to 14 min old`. */
function updatedLine(rows: readonly BoardRow[], now: Date): string {
  const ages = rows.flatMap((r) => (r.state !== undefined && r.state.lastReadAt > 0 ? [now.getTime() - r.state.lastReadAt] : []));
  const updated = `Updated ${now.toISOString().slice(11, 16)} UTC`;
  if (ages.length === 0) return `<i>${updated}</i>`;
  const low = ageText(Math.min(...ages));
  const high = ageText(Math.max(...ages));
  if (low === high) return `<i>${updated}, readings ${low} old</i>`;
  const unit = (t: string): string => t.slice(t.indexOf(' '));
  const from = unit(low) === unit(high) ? low.slice(0, low.indexOf(' ')) : low;
  return `<i>${updated}, readings ${from} to ${high} old</i>`;
}

const NO_PROBES = 'No supplier checks are set up. Add a driver under ops.status.drivers or an account under ops.status.accounts.';

/** One uptime target on the board: its name and the state of its `ops_status_target` row. */
export interface BoardTarget {
  name: string;
  state: 'up' | 'down' | 'unknown';
}

/** The most down targets that the uptime line names. */
const DOWN_NAMES = 10;

/**
 * `🌐 Uptime: 3 up, 0 down`, then the down targets by name, and the targets with no state yet.
 * Undefined when the app has no uptime target.
 */
export function uptimeLine(targets: readonly BoardTarget[]): string | undefined {
  if (targets.length === 0) return undefined;
  const count = (state: BoardTarget['state']): number => targets.filter((t) => t.state === state).length;
  const waiting = count('unknown');
  const counts = `🌐 Uptime: ${count('up')} up, ${count('down')} down${waiting > 0 ? `, ${waiting} waiting` : ''}`;
  const down = targets.filter((t) => t.state === 'down').map((t) => `<b>${escapeHtml(t.name)}</b>`);
  if (down.length === 0) return counts;
  const more = down.length > DOWN_NAMES ? ` and ${down.length - DOWN_NAMES} more` : '';
  return `${counts}: ${down.slice(0, DOWN_NAMES).join(', ')}${more}`;
}

/**
 * The board in Telegram HTML: the title, a line of counts, one line per probe (failing first,
 * then low, then ok, then waiting), the uptime line when the app has uptime targets, and the
 * update time with the age of the readings. Every value is escaped. A text over the Telegram
 * limit drops probe lines from the end and says how many.
 */
export function renderStatus(title: string, rows: BoardRow[], now: Date, targets: readonly BoardTarget[] = []): string {
  const head = `📊 <b>${escapeHtml(title)}</b>`;
  const uptime = uptimeLine(targets);
  if (rows.length === 0) return [head, NO_PROBES, ...(uptime === undefined ? [] : [uptime])].join('\n');
  const rank = (r: BoardRow): number => MARK_ORDER.indexOf(boardMark(r.state));
  const sorted = rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map(({ r }) => r);
  const lines = sorted.map(supplierLine);
  const top = [head, countsLine(rows.map((r) => boardMark(r.state))), ''];
  const tail = [...(uptime === undefined ? [] : [uptime]), updatedLine(rows, now)];
  const text = (shown: string[], dropped: number): string => [...top, ...shown, ...(dropped > 0 ? [`and ${dropped} more suppliers`] : []), ...tail].join('\n');
  let shown = lines;
  while (shown.length > 0 && text(shown, lines.length - shown.length).length > TELEGRAM_TEXT_LIMIT) shown = shown.slice(0, -1);
  return text(shown, lines.length - shown.length);
}
