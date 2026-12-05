// The state machines: ask for a password reset link, set a new password from the
// link, and accept an invite.
import type { AuthClient } from '../client.mts';
import type { AuthTranslate } from '../messages.mts';
import { navigate } from '../screens.mts';
import { ScreenMachine } from './machine.mts';

/** The state of a one-form screen: busy while the call runs, done after it, and the error text. */
export interface FormState {
  busy: boolean;
  done: boolean;
  error: string | undefined;
  /** The text of the field: the email, the new password. */
  value: string;
}

/** A one-form screen: one call that marks the screen done. */
abstract class FormMachine<P extends { t?: AuthTranslate }, S extends FormState = FormState> extends ScreenMachine<S> {
  constructor(
    protected readonly props: () => P,
    initial: Omit<S, keyof FormState>,
    private readonly overrides: Record<string, string> = {},
  ) {
    super({ busy: false, done: false, error: undefined, value: '', ...initial } as S, () => props().t);
  }

  setValue(value: string): void {
    this.set({ value } as Partial<S>);
  }

  protected abstract call(): Promise<void>;

  /** Shows the text of a failed call. */
  protected fail(err: unknown): void {
    this.set({ error: this.say(err, this.overrides) } as Partial<S>);
    this.crashOn(err);
  }

  async run(): Promise<void> {
    this.set({ busy: true, error: undefined } as Partial<S>);
    try {
      await this.call();
    } catch (err) {
      this.fail(err);
    } finally {
      this.set({ busy: false } as Partial<S>);
    }
  }
}

export type PasswordResetClient = Pick<AuthClient, 'requestPasswordReset'>;

export interface PasswordResetProps {
  client: PasswordResetClient;
  t?: AuthTranslate;
}

/** An email field that asks for a reset link. The answer never tells whether the account exists. */
export class PasswordResetMachine extends FormMachine<PasswordResetProps> {
  constructor(props: () => PasswordResetProps) {
    super(props, {}, { 'auth.input.invalid': 'auth.errors.email' });
  }

  protected async call(): Promise<void> {
    await this.props().client.requestPasswordReset(this.state().value.trim());
    this.set({ done: true });
  }
}

export type PasswordResetConfirmClient = Pick<AuthClient, 'confirmPasswordReset'>;

export interface PasswordResetConfirmProps {
  client: PasswordResetConfirmClient;
  /** The token of the reset link. */
  token: string;
  t?: AuthTranslate;
  /** Called after the new password is set. Default: stay and show the done text. */
  onDone?: () => void;
}

/** A new password from a reset link. Every session of the account ends. */
export class PasswordResetConfirmMachine extends FormMachine<PasswordResetConfirmProps> {
  constructor(props: () => PasswordResetConfirmProps) {
    super(props, {});
  }

  protected async call(): Promise<void> {
    const { client, token, onDone } = this.props();
    await client.confirmPasswordReset(token, this.state().value);
    this.set({ done: true });
    onDone?.();
  }
}

export type InviteAcceptClient = Pick<AuthClient, 'peekInvite' | 'acceptInvite'>;

export interface InviteAcceptProps {
  client: InviteAcceptClient;
  /** The token of the invite link. */
  token: string;
  t?: AuthTranslate;
  /** Called after the accept. Default: go to `/`. */
  onAccepted?: (roleId: string | null) => void;
}

export interface InviteState extends FormState {
  /** The masked invited email: undefined until the invite loads, null when it has none. */
  email: string | null | undefined;
}

/** The invited email (masked) and an accept button for the signed-in user. */
export class InviteAcceptMachine extends FormMachine<InviteAcceptProps, InviteState> {
  constructor(props: () => InviteAcceptProps) {
    super(props, { email: undefined });
  }

  override mount(): () => void {
    void this.peek();
    return () => undefined;
  }

  private async peek(): Promise<void> {
    const { client, token } = this.props();
    try {
      this.set({ email: (await client.peekInvite(token)).email });
    } catch (err) {
      this.fail(err);
    }
  }

  protected async call(): Promise<void> {
    const { client, token, onAccepted } = this.props();
    const { roleId } = await client.acceptInvite(token);
    this.set({ done: true });
    (onAccepted ?? (() => navigate('/')))(roleId);
  }
}
