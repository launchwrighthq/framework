// The base of the screen state machines. A machine holds the state and the rules of one screen and
// imports no UI library: the React and the Solid views read `state()`, listen with `subscribe`,
// call the actions, and keep only the markup and the focus.
import { type AuthTranslate, englishAuthTranslator } from '../messages.mts';
import { errorText, say, unexpected } from '../screens.mts';

export class ScreenMachine<S extends object> {
  private current: S;
  private readonly listeners = new Set<() => void>();
  /**
   * Takes a failure that the screen cannot explain, after the screen shows the unknown error. The
   * default throws it out of the action. The React binding sets one that throws it in the next render.
   */
  crash: (err: unknown) => void = (err) => {
    throw err;
  };

  constructor(
    initial: S,
    private readonly translate: () => AuthTranslate | undefined,
  ) {
    this.current = initial;
  }

  readonly state = (): S => this.current;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** Runs when the view mounts. Gives the cleanup of the unmount. */
  mount(): () => void {
    return () => undefined;
  }

  /** The `t` of the screen: the `t` prop of the moment, else English. */
  readonly t: AuthTranslate = (key, values) => (this.translate() ?? englishAuthTranslator)(key, values);

  protected set(patch: Partial<S>): void {
    this.current = { ...this.current, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  /** The text of a failed call. An unexpected failure goes on to `crash` after the caller shows the text. */
  protected say(err: unknown, overrides?: Record<string, string>): string {
    return say(this.t, errorText(err, overrides));
  }

  /** Passes an unexpected failure to `crash`. */
  protected crashOn(err: unknown): void {
    if (unexpected(err)) this.crash(err);
  }
}

/** The props of the 6-digit code input of both kits, besides the ref. */
export interface CodeInputFields {
  digits: string[];
  onDigits: (digits: string[]) => void;
  /** Called when the last empty input gets a digit. */
  onComplete?: (code: string) => void;
  legend: string;
  t: AuthTranslate;
  invalid?: boolean;
  disabled?: boolean;
  /** The id of the error text, for `aria-describedby`. */
  describedBy?: string;
  /** Focuses the first input when the page loads, through the `autofocus` attribute of the markup. */
  autofocus?: boolean;
}

/** The props of the buttons of a dialog in both kits: the action, then Cancel. */
export interface DialogActionsFields {
  label: string;
  /** The text of the Cancel button. */
  cancel: string;
  onCancel: () => void;
  /** Not needed for a submit button. */
  onAction?: () => void;
  /** The action submits the form of the dialog. */
  submit?: boolean;
  danger?: boolean;
  loading?: boolean;
  disabled?: boolean;
}

/** The resend wait of a code screen: whole seconds, shown through `show` once per second. */
export class Countdown {
  private timer: ReturnType<typeof setInterval> | undefined;
  private left = 0;

  constructor(private readonly show: (left: number) => void) {}

  start(seconds: number): void {
    this.stop();
    this.left = Math.max(0, seconds);
    this.show(this.left);
    this.resume();
  }

  /** Runs the wait on after a mount. */
  resume(): void {
    if (this.timer !== undefined || this.left <= 0) return;
    this.timer = setInterval(() => {
      this.left = Math.max(0, this.left - 1);
      this.show(this.left);
      if (this.left <= 0) this.stop();
    }, 1000);
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }
}

/** The state of a screen that loads its data on mount, with a retry after a failure. */
export interface Loaded<T> {
  data?: T | undefined;
  failed: boolean;
  error?: string | undefined;
}

/** True while the data of a screen loads. */
export function isLoading(s: Loaded<unknown>): boolean {
  return s.data === undefined && !s.failed;
}

/** A screen that loads its data on mount. `run` loads again, for the retry button. */
export abstract class LoadMachine<T, S extends Loaded<T>> extends ScreenMachine<S> {
  protected abstract fetch(): Promise<T>;

  /** Loads the data on mount, unless the screen started with the data that the page loaded. */
  override mount(): () => void {
    if (this.state().data === undefined) void this.run();
    return () => undefined;
  }

  async run(): Promise<void> {
    this.set({ failed: false, error: undefined, data: undefined } as Partial<S>);
    try {
      const data = await this.fetch();
      this.set({ data } as Partial<S>);
    } catch (err) {
      this.set({ failed: true } as Partial<S>);
      this.fail(err);
    }
  }

  /** Shows the text of a failed call. */
  protected fail(err: unknown): void {
    this.set({ error: this.say(err) } as Partial<S>);
    this.crashOn(err);
  }

  /** Changes the loaded data, for example after a revoke. */
  protected change(update: (data: T) => T): void {
    const data = this.state().data;
    if (data !== undefined) this.set({ data: update(data) } as Partial<S>);
  }
}
