// The registry of the partner console entries: the widgets of the Overview board and the pages.
// It has the rule of `NamedRegistry`: a second entry of one key throws
// `partners.<what>.duplicate`, so a product entry never replaces a framework entry. It loads no
// server code, so the partner console bundle can take it.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

export class KeyedRegistry<T> {
  private readonly entries = new Map<string, T>();

  /** `what` names an entry in the error code; `keyOf` gives the key of an entry, such as its id or path. */
  constructor(
    readonly what: string,
    private readonly keyOf: (entry: T) => string,
  ) {}

  /** Adds entries in order. A known key throws `partners.<what>.duplicate`. */
  register(...entries: readonly T[]): this {
    for (const entry of entries) {
      const key = this.keyOf(entry);
      if (this.entries.has(key)) {
        throw new LaunchwrightError(`partners.${this.what}.duplicate`, `A partner ${this.what} "${key}" is registered already. Give the product entry its own key.`, { context: { key } });
      }
      this.entries.set(key, entry);
    }
    return this;
  }

  /** Every entry, in the order of registration. */
  list(): T[] {
    return [...this.entries.values()];
  }
}
