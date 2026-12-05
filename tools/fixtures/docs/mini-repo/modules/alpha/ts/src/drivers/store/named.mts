// A store that takes its name from the caller. One class serves several names.
import { BaseDriver } from '@launchwrighthq/kernel';

/** Config of the named store. */
export const namedConfig = { prefix: 'named' };

export class NamedStoreDriver extends BaseDriver {
  constructor(name = 'named') {
    super(name, '2', []);
  }
}
