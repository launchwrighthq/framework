import type { Logger } from '@launchwrighthq/kernel';

export interface RecordingLogger extends Logger {
  readonly lines: { level: 'debug' | 'info' | 'warn' | 'error'; message: string; fields: object | undefined }[];
}

/** A logger that keeps its lines. A child writes to the same list. */
export function recordingLogger(): RecordingLogger {
  const lines: RecordingLogger['lines'] = [];
  const at = (level: 'debug' | 'info' | 'warn' | 'error') => (message: string, fields?: object) => void lines.push({ level, message, fields });
  const logger: RecordingLogger = { lines, debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error'), child: () => logger };
  return logger;
}
