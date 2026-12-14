// The one event shape of the status app. Every source (probes, uptime, Alertmanager, mail, other
// apps, project sources) gives events of this shape, and the router decides where each one goes.
import { z } from '@launchwrighthq/kernel';
import { SEVERITIES, type Severity } from '../../drivers/alerts/contract.mts';

/** The built-in sources. A project source adds its own name. */
export const EVENT_SOURCES = ['probe', 'uptime', 'alertmanager', 'mail', 'app'] as const;

export const EVENT_STATES = ['firing', 'resolved'] as const;
export type EventState = (typeof EVENT_STATES)[number];

/** What a mail rule matches on. Only the `mail` source sets it. */
export interface EventMail {
  from: string;
  subject: string;
  /** The `Message-ID` of the mail. The router stores each one once. */
  messageId: string;
}

export interface StatusEvent {
  source: string;
  /** Stable per fault, for example `probe.runpod/main.balance` or `uptime.api-prod`. */
  key: string;
  severity: Severity;
  state: EventState;
  /** Plain text. The router escapes it for HTML. */
  title: string;
  body?: string;
  labels?: Record<string, string>;
  /** An Alertmanager `generatorURL`, a log query or a dashboard. */
  link?: string;
  mail?: EventMail;
}

export const statusEventSchema = z.strictObject({
  source: z.string().regex(/^[a-z][a-z0-9_-]*$/),
  key: z.string().min(1).max(300),
  severity: z.enum(SEVERITIES),
  state: z.enum(EVENT_STATES),
  title: z.string().min(1),
  body: z.string().optional(),
  labels: z.record(z.string(), z.string()).optional(),
  link: z.url().optional(),
  mail: z.strictObject({ from: z.string(), subject: z.string(), messageId: z.string().min(1) }).optional(),
});

/** What the router did with one event. */
export interface RouteResult {
  /** The id of the `ops_status_event` row. */
  eventId: string;
  /** The chat ids that got a message. */
  delivered: string[];
  /** A rule dropped the event. */
  dropped: boolean;
  /** A mute matched the key. */
  muted: boolean;
  /** The dedupe window held the event back. */
  held: boolean;
  /** The event repeats a stored mail `messageId`, so the router did nothing. */
  duplicate: boolean;
}

/** Where every source sends its events. `StatusRouter` implements it; a test passes a fake. */
export interface StatusEventSink {
  route(event: StatusEvent): Promise<RouteResult>;
  /** Routes the events of one run. More than 10 events for one chat fold into one message. */
  routeMany(events: StatusEvent[]): Promise<RouteResult[]>;
}

export type { Severity };
