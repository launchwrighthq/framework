// A registry of named entries: capture adapters, fraud signals, qualifiers and the other product
// rules of a module. A second entry of one name throws, so two modules never fight over a name.
import { LaunchwrightError } from '@launchwrighthq/kernel';

export interface Named {
  readonly name: string;
}

export class NamedRegistry<T extends Named> {
  private readonly entries = new Map<string, T>();

  /** `what` names an entry in the error codes: `<module>.<what>.duplicate`, `<module>.<what>.unknown`. */
  constructor(
    readonly what: string,
    readonly module: string = 'referrals',
  ) {}

  /** Adds an entry. A known name throws `<module>.<what>.duplicate`. */
  register(entry: T): this {
    if (this.entries.has(entry.name)) {
      throw new LaunchwrightError(`${this.module}.${this.what}.duplicate`, `A ${this.what} "${entry.name}" is registered already.`, { context: { name: entry.name } });
    }
    this.entries.set(entry.name, entry);
    return this;
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /** The entry of a name, or undefined. */
  find(name: string): T | undefined {
    return this.entries.get(name);
  }

  /** The entry of a name. An unknown name throws `<module>.<what>.unknown`. */
  get(name: string): T {
    const entry = this.entries.get(name);
    if (entry === undefined) {
      throw new LaunchwrightError(`${this.module}.${this.what}.unknown`, `No ${this.what} "${name}" is registered. Registered: ${[...this.entries.keys()].join(', ') || 'none'}.`, {
        context: { name },
      });
    }
    return entry;
  }

  /** Every entry, in the order of registration. */
  list(): T[] {
    return [...this.entries.values()];
  }
}
