// The state machines of the sessions screen and the impersonation banner.
import type { AuthClient, CurrentSession, SessionRow, SessionsView } from '../client.mts';
import type { AuthTranslate } from '../messages.mts';
import { navigate, unexpected } from '../screens.mts';
import { type Loaded, LoadMachine, ScreenMachine } from './machine.mts';

export type SessionsClient = Pick<AuthClient, 'sessions' | 'revokeSession' | 'revokeOtherSessions'>;

export interface SessionsProps {
  client: SessionsClient;
  t?: AuthTranslate;
  /** The locale of the dates. Default `en`. */
  locale?: string;
  /** The sessions that the page loaded before the render, for example on the server. The screen then loads them only for a retry. */
  sessions?: SessionsView;
}

export interface SessionsState extends Loaded<SessionsView> {
  /** The id of the session that a revoke runs on, `others` for all others, else undefined. */
  busy: string | undefined;
  /** True while the dialog of "sign out all others" is open. */
  confirm: boolean;
  status: string | undefined;
  /** Moves on each time the heading takes the focus. */
  focusTick: number;
}

/** The sessions that are not this one. */
export function otherSessions(view: SessionsView | undefined): SessionRow[] {
  return (view?.sessions ?? []).filter((r) => !r.current);
}

/** The live sessions with place, time zone and device; revoke one, or all others after a confirmation. */
export class SessionsMachine extends LoadMachine<SessionsView, SessionsState> {
  constructor(private readonly props: () => SessionsProps) {
    super({ data: props().sessions, failed: false, busy: undefined, confirm: false, status: undefined, focusTick: 0 }, () => props().t);
  }

  protected fetch(): Promise<SessionsView> {
    return this.props().client.sessions();
  }

  ask(confirm: boolean): void {
    this.set({ confirm });
  }

  async revoke(row: SessionRow): Promise<void> {
    this.set({ busy: row.id, error: undefined, status: undefined });
    try {
      await this.props().client.revokeSession(row.id);
      this.change((v) => ({ ...v, sessions: v.sessions.filter((r) => r.id !== row.id) }));
      this.set({ status: this.t('auth.sessions.revoked'), focusTick: this.state().focusTick + 1 });
    } catch (err) {
      this.fail(err);
    } finally {
      this.set({ busy: undefined });
    }
  }

  async revokeOthers(): Promise<void> {
    this.set({ busy: 'others', error: undefined, status: undefined });
    try {
      const count = await this.props().client.revokeOtherSessions();
      this.change((v) => ({ ...v, sessions: v.sessions.filter((r) => r.current) }));
      this.set({ confirm: false, status: this.t('auth.sessions.revokedOthers', { count }), focusTick: this.state().focusTick + 1 });
    } catch (err) {
      this.set({ confirm: false });
      this.fail(err);
    } finally {
      this.set({ busy: undefined });
    }
  }
}

export type ImpersonationClient = Pick<AuthClient, 'currentSession' | 'stopImpersonation'>;

export interface ImpersonationBannerProps {
  client: ImpersonationClient;
  /** The session, when the page has it. Without it the banner loads `GET /auth/session`. */
  session?: CurrentSession;
  t?: AuthTranslate;
  /** Default: go to `/`. `restored` is true when the operator's own session is back. */
  onStopped?: (restored: boolean) => void;
}

export interface ImpersonationState {
  session: CurrentSession | undefined;
  busy: boolean;
  stopped: boolean;
  error: string | undefined;
}

/** A banner while an operator acts as a user, with "Stop". It shows nothing for another session. */
export class ImpersonationMachine extends ScreenMachine<ImpersonationState> {
  constructor(private readonly props: () => ImpersonationBannerProps) {
    super({ session: props().session, busy: false, stopped: false, error: undefined }, () => props().t);
  }

  override mount(): () => void {
    if (this.props().session === undefined) void this.load();
    return () => undefined;
  }

  private async load(): Promise<void> {
    try {
      this.set({ session: await this.props().client.currentSession() });
    } catch (err) {
      // No session (401) or no answer: there is no impersonation to show.
      if (unexpected(err)) this.crash(err);
    }
  }

  async stop(): Promise<void> {
    this.set({ busy: true, error: undefined });
    const { client, onStopped } = this.props();
    try {
      const { restored } = await client.stopImpersonation();
      this.set({ stopped: true });
      (onStopped ?? (() => navigate('/')))(restored);
    } catch (err) {
      this.set({ error: this.say(err) });
      this.crashOn(err);
    } finally {
      this.set({ busy: false });
    }
  }
}
