// The state machines of the sign-in screens: the email step with the other methods,
// and the code entry. The React and the Solid views bind them.
import type { AuthClient, AuthOptions, SignInResult } from '../client.mts';
import type { AuthTranslate } from '../messages.mts';
import { emptyCode, errorText, navigate, nextUrl, type OtherMethod, otherMethods, say, signInMode, type SignInMode } from '../screens.mts';
import { Countdown, ScreenMachine } from './machine.mts';

export type SignInClient = Pick<AuthClient, 'options' | 'requestMagicLink' | 'requestCode' | 'verifyCode' | 'signInWithPassword' | 'oidcStartUrl'>;

export interface SignInProps {
  client: SignInClient;
  t?: AuthTranslate;
  /** The options of `GET /auth/options`. Without them the screen loads them. */
  options?: AuthOptions;
  /** Link or code. Default: from the options. */
  mode?: SignInMode;
  /** The wait before the user can ask again. 30 seconds. */
  resendSeconds?: number;
  /** Called after the first factor. Default: go to `next`, else the redirect of the options. */
  onSignedIn?: (result: SignInResult) => void;
}

export type SignInStep = 'loading' | 'failed' | 'email' | 'sent' | 'code' | 'password';

/** The mode of the email step: the `mode` prop, else from the options. */
export function modeOf(mode: SignInMode | undefined, options: AuthOptions | undefined): SignInMode {
  return mode ?? (options === undefined ? 'none' : signInMode(options));
}

/** The other sign-in methods of the options. */
export function othersOf(options: AuthOptions | undefined): OtherMethod[] {
  return options === undefined ? [] : otherMethods(options);
}

export interface SignInState {
  options: AuthOptions | undefined;
  step: SignInStep;
  email: string;
  password: string;
  busy: boolean;
  error: string | undefined;
  fieldError: string | undefined;
  /** The seconds until the user can ask again. */
  left: number;
}

/**
 * Sign in: an email field that sends a magic link or a 6-digit code, per the options, and the other
 * methods that are on (password, Google, Telegram).
 */
export class SignInMachine extends ScreenMachine<SignInState> {
  private readonly wait = new Countdown((left) => this.set({ left }));

  constructor(private readonly props: () => SignInProps) {
    const given = props().options;
    super({ options: given, step: given === undefined ? 'loading' : 'email', email: '', password: '', busy: false, error: undefined, fieldError: undefined, left: 0 }, () => props().t);
  }

  get mode(): SignInMode {
    return modeOf(this.props().mode, this.state().options);
  }

  get others(): OtherMethod[] {
    return othersOf(this.state().options);
  }

  get resendSeconds(): number {
    return this.props().resendSeconds ?? 30;
  }

  get client(): SignInClient {
    return this.props().client;
  }

  override mount(): () => void {
    if (this.props().options === undefined) void this.load();
    this.wait.resume();
    return () => this.wait.stop();
  }

  setEmail(email: string): void {
    this.set({ email });
  }

  setPassword(password: string): void {
    this.set({ password });
  }

  show(step: 'email' | 'password'): void {
    this.set({ step });
  }

  readonly done = (result: SignInResult): void => {
    (this.props().onSignedIn ?? ((r) => navigate(nextUrl(r, this.state().options))))(result);
  };

  private fail(err: unknown, field = false): void {
    const text = errorText(err, { 'auth.input.invalid': 'auth.errors.email' });
    if (field && text.key === 'auth.errors.email') this.set({ fieldError: say(this.t, text) });
    else this.set({ error: say(this.t, text) });
    this.crashOn(err);
  }

  async load(): Promise<void> {
    this.set({ step: 'loading', error: undefined });
    try {
      const options = await this.client.options();
      this.set({ options, step: 'email' });
    } catch (err) {
      this.set({ step: 'failed' });
      this.fail(err);
    }
  }

  async send(): Promise<void> {
    this.set({ busy: true, error: undefined, fieldError: undefined });
    try {
      const email = this.state().email.trim();
      if (this.mode === 'link') await this.client.requestMagicLink(email);
      else await this.client.requestCode(email);
      this.wait.start(this.resendSeconds);
      this.set({ step: this.mode === 'link' ? 'sent' : 'code' });
    } catch (err) {
      this.fail(err, true);
    } finally {
      this.set({ busy: false });
    }
  }

  async withPassword(): Promise<void> {
    this.set({ busy: true, error: undefined });
    try {
      const s = this.state();
      this.done(await this.client.signInWithPassword(s.email.trim(), s.password));
    } catch (err) {
      this.fail(err);
    } finally {
      this.set({ busy: false });
    }
  }

  /** Runs a form action, unless one runs already. */
  submit(action: 'send' | 'password'): void {
    if (this.state().busy) return;
    void (action === 'send' ? this.send() : this.withPassword());
  }
}

export type CodeEntryClient = Pick<AuthClient, 'requestCode' | 'verifyCode'>;

export interface CodeEntryProps {
  client: CodeEntryClient;
  email: string;
  t?: AuthTranslate;
  /** The wait before the user can ask again. 30 seconds. */
  resendSeconds?: number;
  /** The seconds left of a wait that started before this screen. Default: a full wait. */
  startedAt?: number;
  onSignedIn: (result: SignInResult) => void;
  /** Shows "Use another email address" when given. */
  onBack?: () => void;
}

export interface CodeEntryState {
  digits: string[];
  busy: boolean;
  closed: boolean;
  error: string | undefined;
  status: string | undefined;
  /** Moves on each time the first empty digit takes the focus again. */
  focusTick: number;
  left: number;
}

/**
 * Code entry: six inputs with paste support, resend with a countdown, and the error, expired and
 * locked states. A full code is sent at once.
 */
export class CodeEntryMachine extends ScreenMachine<CodeEntryState> {
  private readonly wait = new Countdown((left) => this.set({ left }));
  private running = false;
  private started = false;

  constructor(private readonly props: () => CodeEntryProps) {
    super({ digits: emptyCode(), busy: false, closed: false, error: undefined, status: undefined, focusTick: 0, left: 0 }, () => props().t);
  }

  private get resendSeconds(): number {
    return this.props().resendSeconds ?? 30;
  }

  override mount(): () => void {
    if (this.started) this.wait.resume();
    else this.wait.start(this.props().startedAt ?? this.resendSeconds);
    this.started = true;
    return () => this.wait.stop();
  }

  setDigits(digits: string[]): void {
    this.set({ digits });
  }

  async verify(code: string): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.set({ busy: true, error: undefined, status: undefined });
    const { client, email, onSignedIn } = this.props();
    try {
      onSignedIn(await client.verifyCode(email, code));
    } catch (err) {
      const text = errorText(err, { 'auth.credentials.invalid': 'auth.errors.codeInvalid' });
      const closed = text.key === 'auth.code.expired' || text.key === 'auth.code.locked';
      this.set({ error: say(this.t, text), digits: emptyCode(), focusTick: this.state().focusTick + 1, ...(closed ? { closed } : {}) });
      this.crashOn(err);
    } finally {
      this.running = false;
      this.set({ busy: false });
    }
  }

  async resend(): Promise<void> {
    this.set({ busy: true, error: undefined });
    const { client, email } = this.props();
    try {
      await client.requestCode(email);
      this.wait.start(this.resendSeconds);
      this.set({ closed: false, digits: emptyCode(), status: this.t('auth.code.sent'), focusTick: this.state().focusTick + 1 });
    } catch (err) {
      this.set({ error: this.say(err) });
      this.crashOn(err);
    } finally {
      this.set({ busy: false });
    }
  }
}
