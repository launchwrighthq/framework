// The state of one uptime target after one minute: the Worker result, and the own check of the
// status app when the Worker failed.
import type { StatusEvent } from './event.mts';

export type TargetState = 'up' | 'down' | 'unknown';

/** The stored part of an `ops_status_target` row that a minute changes. */
export interface TargetCounts {
  state: TargetState;
  /** Minutes in a row where the Worker and the app both failed. */
  failCount: number;
  /** Minutes in a row that did not fail. */
  passCount: number;
  /** Minutes in a row where only the Worker failed. */
  edgeFailCount: number;
  changedAt: Date | null;
  lastBatchAt: Date | null;
  lastCheckAt: Date | null;
}

/** One minute of one target. */
export interface TargetMinute {
  /** The time of the Worker batch. */
  at: Date;
  edgeOk: boolean;
  /** The own check of the app. Undefined when the Worker passed, so the app did not check. */
  appOk?: boolean;
  /** When the app checked. */
  checkedAt?: Date;
}

/** A target turns `up` after this many minutes in a row that did not fail. */
export const UP_AFTER = 2;

/** What changed: the target went down or up, or a Worker-only failure started or ended. */
export type TargetChange = 'down' | 'up' | 'edge' | 'edge-over';

/**
 * The counts after one minute. A minute fails when the Worker and the app both fail. The target
 * turns `down` after `confirmations` failed minutes in a row and `up` after 2 that did not fail.
 * A Worker failure that the app does not confirm is an `edge` change, and its end `edge-over`.
 */
export function nextTarget(prev: TargetCounts, minute: TargetMinute, confirmations: number): { next: TargetCounts; changes: TargetChange[] } {
  const failed = !minute.edgeOk && minute.appOk === false;
  const edgeOnly = !minute.edgeOk && minute.appOk !== false;
  const next: TargetCounts = {
    ...prev,
    failCount: failed ? prev.failCount + 1 : 0,
    passCount: failed ? 0 : prev.passCount + 1,
    edgeFailCount: edgeOnly ? prev.edgeFailCount + 1 : 0,
    lastBatchAt: minute.at,
    lastCheckAt: minute.checkedAt ?? prev.lastCheckAt,
  };
  const changes: TargetChange[] = [];
  if (edgeOnly && prev.edgeFailCount === 0) changes.push('edge');
  if (!edgeOnly && prev.edgeFailCount > 0) changes.push('edge-over');
  if (prev.state !== 'down' && next.failCount >= confirmations) {
    next.state = 'down';
    next.changedAt = minute.at;
    changes.push('down');
  } else if (prev.state !== 'up' && next.passCount >= UP_AFTER) {
    next.state = 'up';
    next.changedAt = minute.at;
    if (prev.state === 'down') changes.push('up');
  }
  return { next, changes };
}

/** The target and the error lines of one minute, for the event body. */
export interface TargetFacts {
  name: string;
  url: string;
  edgeError?: string | undefined;
  appError?: string | undefined;
}

/** The uptime event key of a target. */
export const uptimeKey = (name: string): string => `uptime.${name}`;

/** The events of the changes of one minute. The target URL is the link of a firing event. */
export function targetEvents(t: TargetFacts, changes: readonly TargetChange[]): StatusEvent[] {
  const labels = { target: t.name };
  const link = URL.canParse(t.url) ? { link: t.url } : {};
  const lines = [`Worker: ${t.edgeError ?? 'passed'}`, ...(t.appError === undefined ? [] : [`Status app: ${t.appError}`])].join('\n');
  return changes.map((c): StatusEvent => {
    if (c === 'down') return { source: 'uptime', key: uptimeKey(t.name), severity: 'critical', state: 'firing', title: `${t.name} is down`, body: lines, labels, ...link };
    if (c === 'up') return { source: 'uptime', key: uptimeKey(t.name), severity: 'critical', state: 'resolved', title: `${t.name} is up`, labels };
    if (c === 'edge') {
      return { source: 'uptime', key: `${uptimeKey(t.name)}.edge`, severity: 'info', state: 'firing', title: `${t.name}: only the Worker check failed`, body: lines, labels, ...link };
    }
    return { source: 'uptime', key: `${uptimeKey(t.name)}.edge`, severity: 'info', state: 'resolved', title: `${t.name}: the Worker check passes again`, labels };
  });
}
