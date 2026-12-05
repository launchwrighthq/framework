import { BaseDriver } from '@launchwrighthq/kernel';

/** Config of the remote store. */
export interface RemoteStoreConfig {
  url: string;
}

/** A store behind an HTTP API. It needs a network. */
export class RemoteStoreDriver extends BaseDriver {
  constructor(readonly config: RemoteStoreConfig) {
    super('remote-http', '2', []);
  }
}
