// The state machine of the recovery codes screen: the codes are shown once, and new
// codes need a confirmation with an authenticator code.
import type { AuthClient } from '../client.mts';
import type { AuthTranslate } from '../messages.mts';
import { digitsOf } from '../screens.mts';
import { ScreenMachine } from './machine.mts';

export type RecoveryCodesClient = Pick<AuthClient, 'regenerateRecoveryCodes'>;

export interface RecoveryCodesProps {
  client: RecoveryCodesClient;
  /** Codes to show once, for example right after the TOTP setup. */
  codes?: string[];
  t?: AuthTranslate;
  /** Called after the user saved a set of codes. */
  onDone?: () => void;
}

export interface RecoveryCodesState {
  /** The codes on screen, or undefined when none show. */
  shown: string[] | undefined;
  /** True while the confirmation dialog is open. */
  open: boolean;
  code: string;
  busy: boolean;
  error: string | undefined;
  /** Moves on each time the heading takes the focus. */
  focusTick: number;
}

/** True when the confirmation code has its 6 digits. */
export function codeComplete(code: string): boolean {
  return digitsOf(code).length === 6;
}

export class RecoveryCodesMachine extends ScreenMachine<RecoveryCodesState> {
  constructor(private readonly props: () => RecoveryCodesProps) {
    super({ shown: props().codes, open: false, code: '', busy: false, error: undefined, focusTick: 0 }, () => props().t);
  }

  setCode(code: string): void {
    this.set({ code });
  }

  ask(): void {
    this.set({ open: true });
  }

  readonly close = (): void => {
    this.set({ open: false, code: '', error: undefined });
  };

  /** The user saved the codes on screen. */
  saved(): void {
    this.set({ shown: undefined });
    this.props().onDone?.();
  }

  async regenerate(): Promise<void> {
    if (this.state().busy) return;
    this.set({ busy: true, error: undefined });
    try {
      const shown = await this.props().client.regenerateRecoveryCodes(digitsOf(this.state().code));
      this.close();
      this.set({ shown, focusTick: this.state().focusTick + 1 });
    } catch (err) {
      this.set({ error: this.say(err) });
      this.crashOn(err);
    } finally {
      this.set({ busy: false });
    }
  }
}
