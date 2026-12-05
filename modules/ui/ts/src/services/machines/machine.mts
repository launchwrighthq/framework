// The base of the kit state machines. A machine holds the state and the keyboard rules of one
// control and imports no UI library: the React and the Solid kits read `state()`, listen with
// `subscribe`, call the actions, and keep only the markup, the ids and the DOM focus.

export class KitMachine<S extends object> {
  private current: S;
  private readonly listeners = new Set<() => void>();

  constructor(initial: S) {
    this.current = initial;
  }

  readonly state = (): S => this.current;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  protected set(patch: Partial<S>): void {
    this.current = { ...this.current, ...patch };
    for (const listener of [...this.listeners]) listener();
  }
}

/**
 * What a key handler of a machine did with a key. `handled` cancels the default action of the
 * browser, and `consumed` also stops the event, so a parent overlay does not close on it.
 */
export type KeyOutcome = 'ignored' | 'handled' | 'consumed';

/** Applies `outcome` to a keyboard event of either kit. */
export function applyKey(event: { preventDefault(): void; stopPropagation(): void }, outcome: KeyOutcome): void {
  if (outcome === 'ignored') return;
  event.preventDefault();
  if (outcome === 'consumed') event.stopPropagation();
}
