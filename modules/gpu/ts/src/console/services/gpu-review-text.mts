// The sentences of the review dialog: what a change is called, what it stops, and what stays.
import type { ConsoleIconName } from '@launchwrighthq/console/react';
import { dailyOf, type SettingChange } from '../../services/setting-change.mts';
import { parseSettingKey, settingKey, settingRow } from '../../services/setting-keys.mts';
import type { FleetState, LimitRow } from '../../services/state.mts';
import { type OwnValue, ownValues, type StoppingMachine } from '../../services/stop-preview.mts';
import type { PreviewView } from '../http/changes.mts';
import { fieldDef, valueText } from './gpu-fields.mts';
import { type Target, targetName } from './gpu-target.mts';
import { amountsText, durationText, listText, plural, untilReset } from './gpu-text.mts';

export interface ReviewHead {
  title: string;
  confirm: string;
}

type Direction = 'Lower' | 'Raise' | 'Set';

const MODE_TITLES: Readonly<Record<string, { all: ReviewHead; one: (name: string) => ReviewHead }>> = {
  run: { all: { title: 'Resume the GPUs?', confirm: 'Resume' }, one: (name) => ({ title: `Resume ${name}?`, confirm: 'Resume' }) },
  hold: { all: { title: 'Hold new machines?', confirm: 'Hold new machines' }, one: (name) => ({ title: `Hold new machines of ${name}?`, confirm: 'Hold new machines' }) },
  stop: { all: { title: 'Stop all GPUs?', confirm: 'Stop all GPUs' }, one: (name) => ({ title: `Stop ${name}?`, confirm: `Stop ${name}` }) },
};

/** Whether a number or each amount of a money value goes down or up. No limit is above every limit. */
function direction(now: unknown, next: unknown): Direction {
  const amounts = (value: unknown): Record<string, number> => dailyOf(value) ?? (typeof value === 'number' ? { '': value } : {});
  const [from, to] = [amounts(now), amounts(next)];
  const steps = [...new Set([...Object.keys(from), ...Object.keys(to)])].map((key) => (to[key] ?? Number.POSITIVE_INFINITY) - (from[key] ?? Number.POSITIVE_INFINITY)).filter((step) => step !== 0 && !Number.isNaN(step));
  if (steps.length === 0) return 'Set';
  if (steps.every((step) => step < 0)) return 'Lower';
  return steps.every((step) => step > 0) ? 'Raise' : 'Set';
}

const isAmount = (value: unknown): boolean => typeof value === 'number' || dailyOf(value) !== null;

/** The title and the confirm button of a review. */
export function reviewHead(state: FleetState, target: Target, changes: readonly SettingChange[]): ReviewHead {
  const name = targetName(state, target);
  const only = changes.length === 1 ? changes[0] : undefined;
  const field = only === undefined ? undefined : parseSettingKey(only.key)?.field;
  if (only === undefined || field === undefined) return { title: `Save ${changes.length} changes of ${name}?`, confirm: 'Save changes' };
  const label = (fieldDef(field)?.label ?? field).toLowerCase().replaceAll('gpu', 'GPU');
  if (state.unused.includes(only.key)) return { title: `Remove the unused setting ${only.key}?`, confirm: 'Remove' };
  if (only.value === null) return { title: `Use the inherited ${label} for ${name}?`, confirm: 'Use inherited' };
  const mode = field === 'mode' ? MODE_TITLES[String(only.value)] : undefined;
  if (mode !== undefined) return target.level === 'limit' ? mode.all : mode.one(name);
  const now = settingRow(state, only.key)?.value;
  const verb = isAmount(only.value) ? direction(now, only.value) : 'Set';
  if (field === 'daily' && only.value !== 'none') return { title: `${verb} the ${name.replace(/^the /, '')} limit to ${valueText(state, field, only.value)}?`, confirm: `${verb} the limit` };
  return { title: `${verb} ${label} of ${name} to ${valueText(state, field, only.value)}?`, confirm: verb === 'Set' ? 'Save change' : `${verb} it` };
}

/** `Daily limit: $50.00 to $40.00`, for a review of several changes. */
export function changeLine(state: FleetState, change: SettingChange): string {
  const at = parseSettingKey(change.key);
  if (at === undefined) return change.key;
  const label = fieldDef(at.field)?.label ?? at.field;
  const now = valueText(state, at.field, settingRow(state, change.key)?.value);
  return `${label}: ${now} to ${change.value === null ? 'the inherited value' : valueText(state, at.field, change.value)}`;
}

const used = (limit: LimitRow, daily: unknown): boolean => Object.entries(dailyOf(daily) ?? {}).some(([currency, most]) => (limit.spent[currency] ?? 0) >= most);

/** The limits that a change of `daily` makes used up. */
function usedUp(state: FleetState, preview: PreviewView, changes: readonly SettingChange[]): LimitRow[] {
  return changes.flatMap((change) => {
    const at = parseSettingKey(change.key);
    if (at?.field !== 'daily') return [];
    return state.limits.filter((limit) => {
      if (used(limit, limit.daily) || !used(limit, change.value)) return false;
      if (at.level === 'defaults') return limit.level === 'group' && preview.groups.some((group) => group.name === limit.name);
      return at.level === 'limit' ? limit.level === 'environment' : limit.level === at.level && limit.name === at.name;
    });
  });
}

/** Why something stops, in full sentences. Empty when nothing stops because of its spend. */
export function reviewLead(state: FleetState, preview: PreviewView, changes: readonly SettingChange[], now: number): string[] {
  const limits = usedUp(state, preview, changes);
  const again = `It starts again at 00:00 UTC, in ${untilReset(now)}.`;
  const spent = limits.map((limit) => `${limit.name} already spent ${amountsText(limit.spent, state.currency[0] ?? 'USD')} today, so it stops now.`);
  const shared = [...new Set(preview.stops.filter((stop) => stop.kind === 'share').map((stop) => stop.group))];
  const kept = shared.length === 0 ? [] : [`The money left today is kept for the other groups, so ${listText(shared)} stops now.`];
  return spent.length + kept.length === 0 ? [] : [...spent, ...kept, again];
}

export interface Effect {
  icon: ConsoleIconName;
  text: string;
  /** The machines that the line is about. */
  names: string[];
}

/** The machines that leave in one way, in one line. */
function stopLine(stops: readonly StoppingMachine[], icon: ConsoleIconName, text: (count: string, one: boolean) => string, kind: string): Effect[] {
  if (stops.length === 0) return [];
  return [{ icon, text: text(plural(stops.length, `${kind} machine`), stops.length === 1), names: stops.map((stop) => `${stop.label} (${stop.pool}, ${stop.gpus} x ${stop.card})`) }];
}

/** What the change does, one line each. */
export function reviewEffects(state: FleetState, preview: PreviewView): Effect[] {
  const { stops } = preview;
  const graces = [...new Set(stops.filter((stop) => stop.way === 'grace').map((stop) => stop.seconds))].sort((a, b) => a - b);
  const lines: Effect[] = [
    ...stopLine(stops.filter((s) => s.way === 'now' && !s.busy), 'server-cog', (count, one) => `${count} ${one ? 'is' : 'are'} released at once`, 'idle'),
    ...stopLine(stops.filter((s) => s.way === 'now' && s.busy), 'triangle-alert', (count, one) => `${count} ${one ? 'stops' : 'stop'} at once and ${one ? 'its job' : 'their jobs'} end`, 'busy'),
    ...graces.flatMap((seconds) =>
      stopLine(stops.filter((s) => s.way === 'grace' && s.seconds === seconds), 'clock', (count, one) => `${count} ${one ? 'gets' : 'get'} ${durationText(seconds)} to finish ${one ? 'its job' : 'their jobs'}`, 'busy'),
    ),
    ...stopLine(stops.filter((s) => s.way === 'idle'), 'clock', (count, one) => `${count} ${one ? 'goes' : 'go'} when ${one ? 'its job ends' : 'their jobs end'}`, 'busy'),
  ];
  const withJobs = (name: string): string => {
    const jobs = state.groups.find((group) => group.name === name)?.waiting;
    return jobs === undefined ? name : `${name} (${jobs})`;
  };
  const waiting = (queued: 'wait' | 'fail'): string[] => preview.groups.filter((group) => group.queued === queued).map((group) => withJobs(group.name));
  if (waiting('wait').length > 0) lines.push({ icon: 'list-checks', text: `Waiting jobs of ${listText(waiting('wait'))} stay in the queue`, names: [] });
  if (waiting('fail').length > 0) lines.push({ icon: 'list-checks', text: `Waiting jobs of ${listText(waiting('fail'))} end with an error`, names: [] });
  if (stops.length === 0) lines.push({ icon: 'check', text: 'No machine stops', names: [] });
  if (stops.length === 0 && preview.groups.length === 0) return lines;
  const touched = new Set([...stops.map((stop) => stop.group), ...preview.groups.map((group) => group.name)]);
  const running = state.limits.filter((limit) => limit.level === 'group' && limit.mode === 'run' && !touched.has(limit.name)).map((limit) => limit.name);
  if (running.length > 0) lines.push({ icon: 'check', text: `${listText(running)} ${running.length === 1 ? 'does' : 'do'} not change`, names: [] });
  return lines;
}

/** A pool or a group that keeps its own value, with the change that makes it follow. */
export interface Exception {
  own: OwnValue;
  change: SettingChange;
  /** `Pool video-long has its own release after idle (120 s) and does not follow.` */
  text: string;
}

export function exceptionText(state: FleetState, own: OwnValue): string {
  const label = (fieldDef(own.field)?.label ?? own.field).toLowerCase().replaceAll('gpu', 'GPU');
  return `${own.level === 'pool' ? 'Pool' : 'Group'} ${own.name} has its own value for "${label}" (${valueText(state, own.field, own.value)}) and does not follow this one.`;
}

/** The groups and pools that do not follow the changes. One that already holds the new value is no exception. */
export function exceptions(state: FleetState, changes: readonly SettingChange[]): Exception[] {
  return changes.flatMap((change) =>
    ownValues(state, change.key)
      .filter((own) => JSON.stringify(own.value) !== JSON.stringify(change.value))
      .map((own) => ({ own, change: { key: settingKey(own.level, own.name, own.field), value: change.value }, text: exceptionText(state, own) })),
  );
}
