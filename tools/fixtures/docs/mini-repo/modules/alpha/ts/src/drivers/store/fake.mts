import { BaseDriver } from '@launchwrighthq/kernel';

/** An in-memory store for tests. It forgets everything at exit. */
export class FakeStoreDriver extends BaseDriver {
  constructor() {
    super('fake', '2', ['ttl', 'scan']);
  }
}
