import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GetCostAndUsageCommand, GetCostAndUsageCommandOutput } from '@aws-sdk/client-cost-explorer';
import { expect } from 'vitest';
import type { CostExplorerLike } from '../../src/services/aws-drivers.mts';

/** A recorded Cost Explorer answer per scenario, and the command input the driver must send. */
export interface AwsFixture {
  supplier: 'aws';
  source: string;
  config: Record<string, unknown>;
  now: string;
  input: Record<string, unknown>;
  scenarios: Record<string, { output?: Record<string, unknown>; error?: { name: string; status: number; message: string } }>;
  expected?: Record<string, unknown>;
}

export function loadAwsFixture(kind: 'status' | 'cost'): AwsFixture {
  return JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'fixtures', 'replay', kind, 'aws.json'), 'utf8')) as AwsFixture;
}

/**
 * A stubbed SDK client. send() checks the command input against the fixture and answers the
 * scenario's output, or throws an SDK-shaped error (`name`, `$metadata.httpStatusCode`).
 */
export function stubCostExplorer(fixture: AwsFixture): CostExplorerLike & { use(s: string): void; sent: Array<Record<string, unknown>> } {
  let scenario = 'healthy';
  const sent: Array<Record<string, unknown>> = [];
  return {
    sent,
    use(s: string) {
      if (!fixture.scenarios[s]) throw new Error(`aws stub: no scenario ${s}`);
      scenario = s;
    },
    async send(command: GetCostAndUsageCommand): Promise<GetCostAndUsageCommandOutput> {
      const input = command.input as unknown as Record<string, unknown>;
      sent.push(input);
      expect(input).toEqual(fixture.input);
      const s = fixture.scenarios[scenario]!;
      if (s.error) {
        const err = Object.assign(new Error(s.error.message), { name: s.error.name, $fault: 'client', $metadata: { httpStatusCode: s.error.status } });
        throw err;
      }
      return { ...(s.output as object), $metadata: { httpStatusCode: 200 } } as GetCostAndUsageCommandOutput;
    },
  };
}
