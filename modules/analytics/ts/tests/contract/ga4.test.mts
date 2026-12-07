import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runContract } from '@launchwrighthq/kernel/testing';
import { MeasurementProtocolGa4Driver } from '../../src/index.mts';
import { FakeGa4Driver, ga4Contract } from '../../src/testing/index.mts';
import { type PixelFixture, recordedFetch } from '../support/recorded.mts';

function fixture(name: string): PixelFixture {
  return JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'fixtures', 'ga4', `${name}.json`), 'utf8')) as PixelFixture;
}

runContract(ga4Contract, () => new FakeGa4Driver());

runContract(ga4Contract, () => {
  const collect = recordedFetch(fixture('measurement-protocol'));
  const debug = recordedFetch(fixture('measurement-protocol-debug'));
  // Each recorded fetch answers one path, so the debug path goes to the debug fixture.
  const f = ((url: string, init?: RequestInit) => (new URL(url).pathname.startsWith('/debug/') ? debug : collect).fetch(url, init)) as typeof fetch;
  return new MeasurementProtocolGa4Driver({}, { fetch: f });
});
