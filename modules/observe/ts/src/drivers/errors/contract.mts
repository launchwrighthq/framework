import type { Driver } from '@launchwrighthq/kernel';

/** The version of the error tracker interface. A breaking change bumps it. */
export const ERRORS_SPEC_VERSION = '1';

/**
 * Capabilities of an error tracker.
 * `export`: capture() sends the event somewhere. The `none` tracker lacks it.
 * `issues`: the tracker reads its issues, events and project keys back (`lw errors`).
 */
export const ERRORS_CAPABILITIES = ['export', 'issues'] as const;

/** One issue (a group of events) as `lw errors list` shows it. */
export interface IssueSummary {
  id: string;
  title: string;
  culprit: string;
  /** The events in the issue. */
  count: number;
  level: string;
  status: string;
  firstSeen: string;
  lastSeen: string;
}

/** One issue with its newest event, as `lw errors show` shows it. */
export interface IssueDetail extends IssueSummary {
  latest?: { eventId: string; exception: Array<{ type: string; value: string }>; tags: Record<string, string> };
}

/** One client key of the project. `dsn` is the public DSN, the one an app puts in its config. */
export interface ProjectKey {
  id: string;
  name: string;
  active: boolean;
  dsn: string;
}

export type ErrorLevel = 'fatal' | 'error' | 'warning' | 'info';

/** What a caller knows about an error. A tracker redacts secret keys before it sends. */
export interface ErrorContext {
  /** The default is `error`. */
  level?: ErrorLevel;
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
  user?: { id: string; email?: string; username?: string };
  request?: { method?: string; url?: string; headers?: Record<string, string> };
}

/** One entry of the exception chain. */
export interface ExceptionInfo {
  type: string;
  value: string;
  /** Stack frames, the oldest call first. */
  frames: Array<{ function?: string; filename?: string; lineno?: number; colno?: number }>;
}

/**
 * An error tracker. capture() returns the event id: 32 lower-case hex characters.
 * A failed send rejects with LaunchwrightError `observe.errors.send`.
 */
export interface ErrorTracker extends Driver {
  capture(error: unknown, context?: ErrorContext): Promise<string>;
  /** Waits for sends in flight. */
  flush(): Promise<void>;
  /** The issues that match `query` (default `is:unresolved`), the newest first. Present only with `issues`. */
  listIssues?(opts: { query?: string; limit: number }): Promise<IssueSummary[]>;
  /** One issue and its newest event. Undefined when there is no such issue. Present only with `issues`. */
  getIssue?(id: string): Promise<IssueDetail | undefined>;
  /** True when the tracker stored the event. Present only with `issues`. */
  hasEvent?(eventId: string): Promise<boolean>;
  /** The client keys of the project. Present only with `issues`. */
  projectKeys?(): Promise<ProjectKey[]>;
}
