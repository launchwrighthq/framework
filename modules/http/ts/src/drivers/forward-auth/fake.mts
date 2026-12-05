import { BaseDriver } from '@launchwrighthq/kernel';
import { forwardActor } from '../../services/forward-sign.mts';
import { FORWARD_AUTH_SPEC_VERSION, type ForwardAuthDriver, type ForwardRequest } from './contract.mts';

/** The header of the fake driver: the plain JSON of the actor fields, or `null`. */
export const FAKE_ACTOR_HEADER = 'x-lw-fake-actor';

/** A forward auth driver for tests: the actor as plain JSON, with no proof. It records each request. */
export class FakeForwardAuth extends BaseDriver implements ForwardAuthDriver {
  readonly owned = [FAKE_ACTOR_HEADER];
  readonly requests: ForwardRequest[] = [];

  constructor() {
    super('fake', FORWARD_AUTH_SPEC_VERSION, []);
  }

  headers(req: ForwardRequest): Record<string, string> {
    this.requests.push(req);
    return { [FAKE_ACTOR_HEADER]: JSON.stringify(req.actor === undefined ? null : forwardActor(req.actor)) };
  }
}
