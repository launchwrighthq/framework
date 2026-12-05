// The base of a screen state: the state of one notification screen and its listeners, with no
// UI library. The React and Solid views read `state` and follow `subscribe`.

export class ScreenState<S extends object> {
  private current: S;
  private readonly listeners = new Set<() => void>();

  constructor(initial: S) {
    this.current = initial;
  }

  /** The state now. Each change gives a new object, so a view can compare by reference. */
  get state(): S {
    return this.current;
  }

  /** Calls `listener` after each change. Returns the unsubscribe function. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  protected update(patch: Partial<S> | ((s: S) => Partial<S>)): void {
    this.current = { ...this.current, ...(typeof patch === 'function' ? patch(this.current) : patch) };
    for (const listener of [...this.listeners]) listener();
  }
}
