import { type Clock, type Logger, systemClock, traceFields } from '@launchwrighthq/kernel';
import type { LogDriver, LogLevel } from '../drivers/log/contract.mts';
import { reportToStderr } from './batch.mts';

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * A kernel Logger that writes through a log driver. A call returns at once; a failed write goes
 * to stderr, because a log call must not throw into the code that logs. A line written inside a
 * trace (`runWithTrace` of the kernel) also gets `requestId` and `traceId`.
 */
export function driverLogger(driver: LogDriver, opts: { level?: LogLevel; clock?: Clock } = {}): Logger {
  const min = LEVELS[opts.level ?? 'info'];
  const clock = opts.clock ?? systemClock;
  const report = reportToStderr(`log driver ${driver.name}`, clock);
  const make = (bindings: object): Logger => {
    const emit = (level: LogLevel, msg: string, fields?: object): void => {
      if (LEVELS[level] < min) return;
      driver.write({ level, msg, time: clock.date(), fields: { ...traceFields(), ...bindings, ...fields } }).catch(report);
    };
    return {
      debug: (m, f) => emit('debug', m, f),
      info: (m, f) => emit('info', m, f),
      warn: (m, f) => emit('warn', m, f),
      error: (m, f) => emit('error', m, f),
      child: (b) => make({ ...bindings, ...b }),
    };
  };
  return make({});
}
