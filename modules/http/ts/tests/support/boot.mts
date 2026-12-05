import { type App, createApp, jsonLogger, type Provider } from '@launchwrighthq/kernel';
import { httpProvider } from '../../src/index.mts';
import { fixedSizingProvider } from '../../src/testing/index.mts';

export const quiet = jsonLogger({ write: () => undefined });

/** A booted app with the http provider and more providers. */
export async function bootApp(config: Record<string, unknown> = {}, providers: Provider[] = []): Promise<App> {
  const app = createApp({ providers: [httpProvider, fixedSizingProvider, ...providers], config, logger: quiet });
  await app.boot();
  return app;
}

/** A CI stamp, as `lw version --env` gives it to the project loader. */
export const STAMP = { version: '1.4.0', release: '1842-a1b2c3d', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', builtAt: '2026-11-20T10:31:07Z' } as const;

/** A logger that keeps its lines. */
export function memoryLogger(): { lines: Array<Record<string, unknown>>; logger: ReturnType<typeof jsonLogger> } {
  const lines: Array<Record<string, unknown>> = [];
  return { lines, logger: jsonLogger({ write: (line: string) => lines.push(JSON.parse(line) as Record<string, unknown>) }) };
}
