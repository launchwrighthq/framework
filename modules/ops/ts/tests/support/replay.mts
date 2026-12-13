import { join } from 'node:path';
import { type HttpFixture, readFixture } from '../../src/testing/replay.mts';

export { type Exchange, type HttpFixture, replay } from '../../src/testing/replay.mts';

export function loadFixture(kind: 'status' | 'cost' | 'inbox', name: string): HttpFixture {
  return readFixture(join(import.meta.dirname, '..', '..', '..', 'fixtures', 'replay', kind, `${name}.json`));
}
