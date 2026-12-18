import { describe, expect, it } from 'vitest';
import { buildCollections, readFromMemory } from '../../../../src/demo/services/collections.mts';
import { type DemoFixture } from '../../../../src/demo/services/fixtures.mts';
import { indexFixtures } from '../../../../src/demo/services/match.mts';

const rows = [
  { id: 'j-1', slug: 'first', kind: 'mail.send', state: 'queued', attempts: 0 },
  { id: 'j-2', slug: 'second', kind: 'mail.send', state: 'paused', attempts: 2 },
  { id: 'j-3', slug: 'third', kind: 'report.build', state: 'dead', attempts: 5 },
];
const detail = { job: { id: 'j-1', slug: 'first', kind: 'mail.send', state: 'queued', attempts: 0, payload: { to: 'ada@example.com' } }, effects: [] };
const fixtures: DemoFixture[] = [
  { method: 'GET', path: '/v1/console/jobs', query: '', status: 200, body: { rows, total: 3 } },
  { method: 'GET', path: '/v1/console/jobs/j-1', query: '', status: 200, body: detail },
  { method: 'GET', path: '/v1/console/jobs/j-1/logs', query: 'page=1', status: 200, body: { lines: ['started'] } },
];

function read(path: string, query = '') {
  return readFromMemory(buildCollections(fixtures), indexFixtures(fixtures), { method: 'GET', path, query });
}

describe('readFromMemory', () => {
  it('leaves a recorded row read to its fixture', () => {
    expect(read('/v1/console/jobs/j-1')).toBeUndefined();
  });

  it('answers an unrecorded row with the recorded answer of another row and its own fields', () => {
    // The payload and the effects come from the recorded row; the list row has neither.
    expect(read('/v1/console/jobs/j-2')).toEqual({
      status: 200,
      body: { job: { id: 'j-2', slug: 'second', kind: 'mail.send', state: 'paused', attempts: 2, payload: { to: 'ada@example.com' } }, effects: [] },
    });
  });

  it('names a row by its slug as well as by its id', () => {
    expect(read('/v1/console/jobs/third')).toEqual({
      status: 200,
      body: { job: { id: 'j-3', slug: 'third', kind: 'report.build', state: 'dead', attempts: 5, payload: { to: 'ada@example.com' } }, effects: [] },
    });
  });

  it('answers a path under an unrecorded row with the recorded answer of the same path and query', () => {
    expect(read('/v1/console/jobs/j-3/logs', 'page=1')).toEqual({ status: 200, body: { lines: ['started'] } });
    expect(read('/v1/console/jobs/j-3/logs', 'page=2')).toBeUndefined();
  });

  it('leaves a segment that names no row to the fixtures', () => {
    expect(read('/v1/console/jobs/kinds')).toBeUndefined();
  });
});
