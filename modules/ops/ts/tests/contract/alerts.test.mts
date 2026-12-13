import { jsonLogger } from '@launchwrighthq/kernel';
import { runContract } from '@launchwrighthq/kernel/testing';
import { type Alert, type AlertSink, FakeAlertSink, LogAlertSink, type Severity } from '../../src/index.mts';
import { type StatusEvent, StatusAlertSink } from '../../src/status/index.mts';
import { alertsContract } from '../../src/testing/index.mts';

/** The status sink, read back from the events it dispatched to the queue. */
const dispatched = new WeakMap<AlertSink, StatusEvent[]>();
runContract(
  alertsContract((d) =>
    (dispatched.get(d) ?? []).map((event) => ({
      key: event.key,
      severity: event.severity,
      message: event.body === undefined ? event.title : `${event.title}\n${event.body}`,
      at: new Date(event.labels?.raisedAt ?? ''),
      suppressed: Number(event.labels?.suppressed ?? 0),
    })),
  ),
  () => {
    const events: StatusEvent[] = [];
    const d = new StatusAlertSink(async (event) => {
      events.push(event);
    });
    dispatched.set(d, events);
    return d;
  },
);

runContract(
  alertsContract((d) => (d as FakeAlertSink).delivered),
  () => new FakeAlertSink(),
);

/** The log sink, read back from the JSON lines the kernel logger wrote. */
const written = new WeakMap<AlertSink, string[]>();
runContract(
  alertsContract((d) =>
    (written.get(d) ?? []).map((line) => {
      const o = JSON.parse(line) as Record<string, unknown>;
      return { key: o.key, severity: o.severity, message: o.message, at: new Date(o.at as string), suppressed: o.suppressed } as Alert & {
        severity: Severity;
      };
    }),
  ),
  () => {
    const lines: string[] = [];
    const d = new LogAlertSink(jsonLogger({ level: 'debug', write: (l) => lines.push(l) }));
    written.set(d, lines);
    return d;
  },
);
