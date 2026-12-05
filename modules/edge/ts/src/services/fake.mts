// The in-memory state of the `fake` edge drivers.
import type { Capability } from './capabilities.mts';
import { EdgeBaseDriver } from './driver.mts';
import { desiredState, SPECS } from './specs.mts';
import type { EdgeChange, EdgeState, Json } from './state.mts';

/**
 * A fake driver that keeps the provider state in a map. `read` gives the stored value of each
 * desired key; `apply` stores the new values. `writes` counts the apply calls with changes.
 */
export abstract class FakeStateDriver<S> extends EdgeBaseDriver<S> {
  readonly state = new Map<string, Json>();
  writes = 0;

  constructor(capability: Capability, initial: EdgeState = {}) {
    super('fake', capability, SPECS[capability].specVersion);
    for (const [k, v] of Object.entries(initial)) this.state.set(k, v);
  }

  async read(settings: S): Promise<EdgeState> {
    const out: EdgeState = {};
    for (const key of Object.keys(desiredState(this.capability, settings))) {
      const value = this.state.get(key);
      if (value !== undefined) out[key] = value;
    }
    return out;
  }

  async apply(_settings: S, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    for (const c of changes) this.state.set(c.key, c.to);
    this.writes += 1;
  }
}
