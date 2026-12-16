// The board of the status app: the head with the worst state and the counts, one group per state
// with one line per probe, the uptime section and the update time, one empty line apart.
import { type ProbeFloors, type ProbeLevel, worse } from '../../services/levels.mts';
import { formatMoney } from '../../services/money.mts';
import { sections } from './layout.mts';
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

/** The emoji of the board head: the worst mark of the board. */
const MARK_EMOJI: Readonly<Record<BoardMark, string>> = { FAIL: '🔴', LOW: '🟠', WARN: '🟠', INFO: '🔵', OK: '🟢', WAIT: '⚪' };
const MARK_WORD: Readonly<Record<BoardMark, string>> = { FAIL: 'failing', LOW: 'low', WARN: 'warning', INFO: 'info', OK: 'ok', WAIT: 'waiting' };
const MARK_HEADING: Readonly<Record<BoardMark, string>> = { FAIL: 'Failing', LOW: 'Low balance', WARN: 'Warning', INFO: 'Info', OK: 'OK', WAIT: 'Not read yet' };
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

/** One line: the name and the reading. */
export function supplierLine(row: BoardRow): string {
  const reading = row.state === undefined ? 'not read yet' : readingText(row, row.state);
  return `${escapeHtml(row.name)}: ${escapeHtml(reading)}`;
}

/** `1 failing, 1 low, 3 ok`: the count of each mark that the board holds. */
function countsLine(marks: readonly BoardMark[]): string {
  return MARK_ORDER.flatMap((m) => {
    const n = marks.filter((x) => x === m).length;
    return n === 0 ? [] : [`${n} ${MARK_WORD[m]}`];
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

/** The most down targets that the uptime section names. */
const DOWN_NAMES = 10;

/**
 * The uptime section: the heading, `3 up, 1 down`, then the down targets by name. Undefined when
 * the app has no uptime target.
 */
export function uptimeLine(targets: readonly BoardTarget[]): string | undefined {
  if (targets.length === 0) return undefined;
  const count = (state: BoardTarget['state']): number => targets.filter((t) => t.state === state).length;
  const waiting = count('unknown');
  const counts = `${count('up')} up, ${count('down')} down${waiting > 0 ? `, ${waiting} waiting` : ''}`;
  const down = targets.filter((t) => t.state === 'down').map((t) => escapeHtml(t.name));
  if (down.length === 0) return ['<b>Uptime</b>', counts].join('\n');
  const more = down.length > DOWN_NAMES ? ` and ${down.length - DOWN_NAMES} more` : '';
  return ['<b>Uptime</b>', counts, `Down: ${down.slice(0, DOWN_NAMES).join(', ')}${more}`].join('\n');
}

/** The emoji of the head: the worst mark, red when a target is down, white when nothing is read. */
function headEmoji(marks: readonly BoardMark[], targets: readonly BoardTarget[]): string {
  if (targets.some((t) => t.state === 'down')) return MARK_EMOJI.FAIL;
  const worst = MARK_ORDER.find((m) => marks.includes(m));
  return worst === undefined ? MARK_EMOJI.WAIT : MARK_EMOJI[worst];
}

/** One section per mark, in board order: the heading, then one line per probe. */
function groupSections(rows: readonly BoardRow[]): string[][] {
  return MARK_ORDER.flatMap((m) => {
    const lines = rows.filter((r) => boardMark(r.state) === m).map(supplierLine);
    return lines.length === 0 ? [] : [[`<b>${MARK_HEADING[m]}</b>`, ...lines]];
  });
}

/**
 * The board in Telegram HTML: the head with the emoji of the worst state, the title and the counts;
 * one group per state (failing first, then low, then ok, then not read yet); the uptime section
 * when the app has uptime targets; and the update time with the age of the readings. Every value is
 * escaped. A text over the Telegram limit drops probe lines from the end and says how many.
 */
export function renderStatus(title: string, rows: BoardRow[], now: Date, targets: readonly BoardTarget[] = []): string {
  const marks = rows.map((r) => boardMark(r.state));
  const head = `${headEmoji(marks, targets)} <b>${escapeHtml(title)}</b>`;
  const uptime = uptimeLine(targets);
  const uptimeSection = uptime === undefined ? [] : [uptime];
  if (rows.length === 0) return sections([head, NO_PROBES], uptimeSection);
  const rank = (r: BoardRow): number => MARK_ORDER.indexOf(boardMark(r.state));
  const sorted = rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map(({ r }) => r);
  const text = (shown: readonly BoardRow[]): string => {
    const dropped = sorted.length - shown.length;
    return sections([head, countsLine(marks)], ...groupSections(shown), dropped > 0 ? [`and ${dropped} more suppliers`] : [], uptimeSection, [updatedLine(rows, now)]);
  };
  let shown = sorted;
  while (shown.length > 0 && text(shown).length > TELEGRAM_TEXT_LIMIT) shown = shown.slice(0, -1);
  return text(shown);
}
