import { BaseDriver } from '@launchwrighthq/kernel';

/** A store in a process map. Use it in one process only. */
export class MemoryStoreDriver extends BaseDriver {
  constructor() {
    super('memory', '2', ['ttl']);
  }
}
