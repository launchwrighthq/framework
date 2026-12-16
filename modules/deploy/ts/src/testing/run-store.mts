import { FakeRunStore } from '../drivers/run-store/fake.mts';

export { MemoryRunLock, MemoryRunLog } from '../drivers/run-store/fake.mts';

/** The fake run store: the lock, the log, the live records and the step logs in memory. */
export function memoryRunStore(cfg: Record<string, unknown> = {}): FakeRunStore {
  return new FakeRunStore(cfg);
}
