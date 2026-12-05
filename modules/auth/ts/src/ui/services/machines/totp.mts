// The state machines of the TOTP screens: the setup with the QR code, the secret and
// the recovery codes, and the challenge after the first factor.
import { type AuthClient, AuthUiError, type SignInResult, type TotpEnrollment } from '../client.mts';
import type { AuthTranslate } from '../messages.mts';
import { copyText, emptyCode, errorText, navigate, say } from '../screens.mts';
import { ScreenMachine } from './machine.mts';

export type TotpSetupClient = Pick<AuthClient, 'enrollTotp' | 'confirmTotp'>;

export interface TotpSetupProps {
  client: TotpSetupClient;
  t?: AuthTranslate;
  /**
   * The enrollment that the page made before the render, for example on the server. The screen
   * then shows it and enrolls no second time on mount.
   */
  enrollment?: TotpEnrollment;
  /** True when the page found TOTP on before the render (`auth.totp.enrolled`). */
  enabled?: boolean;
  /** Called after the user saved the recovery codes. */
  onDone?: () => void;
}

export type TotpSetupStep = 'loading' | 'failed' | 'enabled' | 'scan' | 'codes' | 'done';

export interface TotpSetupState {
  step: TotpSetupStep;
  enrollment: TotpEnrollment | undefined;
  codes: string[];
  digits: string[];
  busy: boolean;
  error: string | undefined;
  copied: boolean;
  /** Moves on each time the first empty digit takes the focus again. */
  focusTick: number;
}

/** TOTP setup: the QR code and the secret, a code to confirm, then the recovery codes, shown once. */
export class TotpSetupMachine extends ScreenMachine<TotpSetupState> {
  private running = false;

  constructor(private readonly props: () => TotpSetupProps) {
    const { enrollment, enabled } = props();
    const step: TotpSetupStep = enabled === true ? 'enabled' : enrollment === undefined ? 'loading' : 'scan';
    super({ step, enrollment, codes: [], digits: emptyCode(), busy: false, error: undefined, copied: false, focusTick: 0 }, () => props().t);
  }

  /** Enrolls once on mount when the page gave no enrollment: each call makes a new secret. */
  override mount(): () => void {
    if (this.state().step === 'loading') void this.enroll();
    return () => undefined;
  }

  setDigits(digits: string[]): void {
    this.set({ digits });
  }

  async enroll(): Promise<void> {
    this.set({ step: 'loading', error: undefined });
    try {
      const enrollment = await this.props().client.enrollTotp();
      this.set({ enrollment, step: 'scan' });
    } catch (err) {
      const enabled = err instanceof AuthUiError && err.code === 'auth.totp.enrolled';
      this.set(enabled ? { step: 'enabled' } : { step: 'failed', error: this.say(err) });
      this.crashOn(err);
    }
  }

  async copySecret(): Promise<void> {
    const secret = this.state().enrollment?.secret;
    if (secret !== undefined) this.set({ copied: await copyText(secret) });
  }

  async confirm(code: string): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.set({ busy: true, error: undefined });
    try {
      const codes = await this.props().client.confirmTotp(code);
      this.set({ codes, enrollment: undefined, step: 'codes' });
    } catch (err) {
      this.set({ error: this.say(err), digits: emptyCode(), focusTick: this.state().focusTick + 1 });
      this.crashOn(err);
    } finally {
      this.running = false;
      this.set({ busy: false });
    }
  }

  /** The user saved the recovery codes. */
  saved(): void {
    this.set({ codes: [], step: 'done' });
    this.props().onDone?.();
  }
}

export type TotpChallengeClient = Pick<AuthClient, 'challengeTotp'>;

export interface TotpChallengeProps {
  client: TotpChallengeClient;
  t?: AuthTranslate;
  /** The days of "trust this browser", the config `auth.totp.trustMs`. 30. */
  trustDays?: number;
  /** Where to go after the sign-in when there is no `onSignedIn`. Default `/`. */
  next?: string;
  onSignedIn?: (result: SignInResult) => void;
  /** The sign-in page, for an expired step. Default `/`. */
  signInUrl?: string;
}

export interface TotpChallengeState {
  digits: string[];
  trust: boolean;
  /** True while the user types a recovery code instead of the TOTP code. */
  recovery: boolean;
  recoveryCode: string;
  busy: boolean;
  expired: boolean;
  error: string | undefined;
  /** Moves on each time the first input takes the focus again. */
  focusTick: number;
}

/** True when the challenge form has a full code or a recovery code. */
export function challengeReady(s: Pick<TotpChallengeState, 'recovery' | 'recoveryCode' | 'digits'>): boolean {
  return s.recovery ? s.recoveryCode.trim() !== '' : s.digits.every((d) => d !== '');
}

/** The TOTP challenge after the first factor, with "trust this browser" and a recovery code instead. */
export class TotpChallengeMachine extends ScreenMachine<TotpChallengeState> {
  private running = false;

  constructor(private readonly props: () => TotpChallengeProps) {
    super({ digits: emptyCode(), trust: false, recovery: false, recoveryCode: '', busy: false, expired: false, error: undefined, focusTick: 0 }, () => props().t);
  }

  get trustDays(): number {
    return this.props().trustDays ?? 30;
  }

  setDigits(digits: string[]): void {
    this.set({ digits });
  }

  setTrust(trust: boolean): void {
    this.set({ trust });
  }

  setRecoveryCode(recoveryCode: string): void {
    this.set({ recoveryCode });
  }

  /** Changes between the TOTP code and a recovery code. */
  toggleRecovery(): void {
    this.set({ error: undefined, recovery: !this.state().recovery, focusTick: this.state().focusTick + 1 });
  }

  /** Sends the code of the form. */
  submit(): Promise<void> {
    const s = this.state();
    return this.verify(s.recovery ? { recoveryCode: s.recoveryCode.trim() } : { code: s.digits.join('') });
  }

  async verify(proof: { code?: string; recoveryCode?: string }): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.set({ busy: true, error: undefined });
    const { client, onSignedIn, next } = this.props();
    try {
      const result = await client.challengeTotp({ ...proof, trust: this.state().trust });
      (onSignedIn ?? (() => navigate(next ?? '/')))(result);
    } catch (err) {
      const text = errorText(err);
      const expired = text.key === 'auth.totpChallenge.expired';
      this.set({ error: say(this.t, text), digits: emptyCode(), focusTick: this.state().focusTick + 1, ...(expired ? { expired } : {}) });
      this.crashOn(err);
    } finally {
      this.running = false;
      this.set({ busy: false });
    }
  }
}
