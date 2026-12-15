import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runContract } from '@launchwrighthq/kernel/testing';
import { describe } from 'vitest';
import type { BackendBlock, TfStateDriver } from '../../src/drivers/tfstate/contract.mts';
import { AwsStateDriver } from '../../src/drivers/tfstate/aws.mts';
import { DigitaloceanStateDriver } from '../../src/drivers/tfstate/digitalocean.mts';
import { FakeStateDriver } from '../../src/drivers/tfstate/fake.mts';
import { HcpStateDriver } from '../../src/drivers/tfstate/hcp.mts';
import { LocalStateDriver } from '../../src/drivers/tfstate/local.mts';
import { S3StateDriver } from '../../src/drivers/tfstate/s3.mts';
import type { StateDriverOptions } from '../../src/services/tfstate-settings.mts';
import { tfstateContract } from '../../src/testing/tfstate-contract.mts';

interface BlockFixture {
  settings: Record<string, unknown>;
  projectRoot?: string;
  block: BackendBlock;
}

function loadBlock(name: string): BlockFixture {
  return JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'fixtures', 'tfstate', `${name}.json`), 'utf8')) as BlockFixture;
}

type StateDriverClass = new (settings: Record<string, unknown>, opts?: StateDriverOptions) => TfStateDriver;

const DRIVERS: Array<[string, StateDriverClass]> = [
  ['aws-lockfile', AwsStateDriver],
  ['aws-dynamodb', AwsStateDriver],
  ['s3', S3StateDriver],
  ['digitalocean', DigitaloceanStateDriver],
  ['hcp', HcpStateDriver],
  ['local', LocalStateDriver],
  ['fake', FakeStateDriver],
];

for (const [name, Driver] of DRIVERS) {
  const fixture = loadBlock(name);
  describe(`tfstate driver ${name}`, () => {
    runContract(tfstateContract({ expected: fixture.block }), () => new Driver(fixture.settings, fixture.projectRoot ? { projectRoot: fixture.projectRoot } : {}));
  });
}
