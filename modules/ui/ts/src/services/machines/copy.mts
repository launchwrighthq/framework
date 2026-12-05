// The state machine of the copy button: the copy, and the copied state for 2 s after it.
import { KitMachine } from './machine.mts';

/** The time the button says "Copied", in milliseconds. */
export const COPIED_MS = 2000;

export interface CopyMachineProps {
  text: string;
  /** Writes the text. Default: `navigator.clipboard.writeText`. */
  copy?: ((text: string) => Promise<void>) | undefined;
  onError?: ((error: unknown) => void) | undefined;
}

export class CopyMachine extends KitMachine<{ copied: boolean }> {
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly props: () => CopyMachineProps) {
    super({ copied: false });
  }

  /** Writes the text. A failure goes to `onError`, and the state stays as it is. */
  copy(): Promise<void> {
    const { text, copy } = this.props();
    const write = copy ?? ((value: string) => navigator.clipboard.writeText(value));
    return write(text).then(
      () => this.copied(),
      (error: unknown) => this.props().onError?.(error),
    );
  }

  /** Stops the timer, for the unmount of the button. */
  stop(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private copied(): void {
    this.stop();
    this.set({ copied: true });
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.set({ copied: false });
    }, COPIED_MS);
  }
}
