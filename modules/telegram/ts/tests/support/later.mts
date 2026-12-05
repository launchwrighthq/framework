// Cleanup steps that run in afterEach, newest first. They run before the teardown guard of the
// testing module, so a closed server leaves no open timer or socket. Every step runs; the first
// failure is thrown after the last step.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach } from 'vitest';

const steps: Array<() => unknown> = [];

afterEach(async () => {
  const failures: unknown[] = [];
  for (const step of steps.splice(0).reverse()) {
    try {
      await step();
    } catch (cause) {
      failures.push(cause);
    }
  }
  if (failures.length > 0) throw failures[0];
});

/** Runs `step` after the current test. */
export function later(step: () => unknown): void {
  steps.push(step);
}

/**
 * Node's `fetch` starts one shared timer at its first request and keeps it for the process. Call
 * this in beforeAll: the first request then runs outside a test, and the teardown guard does not
 * count that library timer against the first test that fetches.
 */
export async function warmFetch(): Promise<void> {
  const server = createServer((_req, res) => res.end('ok'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  await (await fetch(`http://127.0.0.1:${port}/`)).text();
  const closed = new Promise<void>((resolve, reject) => server.close((cause) => (cause ? reject(cause) : resolve())));
  server.closeAllConnections();
  await closed;
}
