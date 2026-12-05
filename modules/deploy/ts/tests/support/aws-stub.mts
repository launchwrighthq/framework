import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import type { ServerSpec } from '../../src/index.mts';

/** One SDK call: the command class name, the input the driver must send, and the answer. */
export interface SdkExchange {
  command: string;
  input: Record<string, unknown>;
  output?: Record<string, unknown>;
  error?: { name: string; status: number; message: string };
}

export interface SdkFixture {
  provider: 'aws';
  source: string;
  config: Record<string, unknown>;
  spec?: ServerSpec;
  existing?: string;
  missing?: string;
  scenarios: Record<string, SdkExchange[]>;
}

export function loadSdkFixture(kind: 'server' | 'target', name: string): SdkFixture {
  return JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'fixtures', 'replay', kind, `${name}.json`), 'utf8')) as SdkFixture;
}

/** The SDK turns these fields into Date objects. */
const DATE_KEYS = new Set(['LaunchTime', 'createdAt', 'startedAt', 'updatedAt']);

function revive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(revive);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, DATE_KEYS.has(k) && typeof v === 'string' ? new Date(v) : revive(v)]));
  }
  return value;
}

/**
 * A stubbed SDK client. send() checks the command class and its input against the next exchange
 * of the scenario, then answers its output or throws an SDK-shaped error (`name`,
 * `$metadata.httpStatusCode`). It never opens a socket.
 */
export function stubSdk(fixture: SdkFixture, scenario: string) {
  let list: SdkExchange[] = [];
  let next = 0;
  const use = (s: string): void => {
    const found = fixture.scenarios[s];
    if (!found) throw new Error(`sdk stub: no scenario ${s}`);
    list = found;
    next = 0;
  };
  use(scenario);
  return {
    use,
    remaining: () => list.length - next,
    async send(command: { constructor: { name: string }; input: unknown }): Promise<never> {
      const ex = list[next];
      if (!ex) throw new Error(`sdk stub: call ${next + 1} (${command.constructor.name}) is past the scenario`);
      next += 1;
      expect(command.constructor.name).toBe(ex.command);
      expect(command.input).toEqual(ex.input);
      if (ex.error) {
        throw Object.assign(new Error(ex.error.message), { name: ex.error.name, $fault: 'client', $metadata: { httpStatusCode: ex.error.status } });
      }
      return { ...(revive(ex.output) as object), $metadata: { httpStatusCode: 200 } } as never;
    },
  };
}
