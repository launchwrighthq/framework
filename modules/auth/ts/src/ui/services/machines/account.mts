// The state machines of one account across devices: devices and sessions grouped by
// device, connected accounts with the step-up, link confirm, the account switcher and the security
// activity.
import { type AccountRow, type ActivityView, type AuthClient, AuthUiError, type DeviceRow, type DevicesView, type IdentityRow, type LinkPeek, type LinkResult, type SessionRow } from '../client.mts';
import type { AuthTranslate } from '../messages.mts';
import { navigate } from '../screens.mts';
import { type Loaded, LoadMachine } from './machine.mts';

/** The state of a list screen with one action at a time: `busy` names the action. */
export interface ActionState<T> extends Loaded<T> {
  busy: string | undefined;
  status: string | undefined;
}

/** A list screen whose actions run one at a time and show their failure in the error region. */
abstract class ActionMachine<T, S extends ActionState<T> = ActionState<T>> extends LoadMachine<T, S> {
  /** Runs `work` as action `key`. */
  protected async act(key: string, work: () => Promise<void>): Promise<void> {
    this.set({ busy: key, error: undefined, status: undefined } as Partial<S>);
    try {
      await work();
    } catch (err) {
      this.fail(err);
    } finally {
      this.set({ busy: undefined } as Partial<S>);
    }
  }

  protected showStatus(status: string): void {
    this.set({ status } as Partial<S>);
  }
}

export type DevicesClient = Pick<AuthClient, 'devices' | 'forgetDevice' | 'renameDevice' | 'endAllSessions' | 'revokeSession'>;

export interface DevicesProps {
  client: DevicesClient;
  t?: AuthTranslate;
  /** The locale of the dates. Default `en`. */
  locale?: string;
  /** Called after "Sign out everywhere". Default: go to `/`. */
  onSignedOut?: () => void;
}

export interface DevicesState extends ActionState<DevicesView> {
  /** The device that the forget dialog asks about. */
  forgetting: DeviceRow | undefined;
  endingAll: boolean;
  /** The id of the device whose name the user edits. */
  editing: string | undefined;
  name: string;
}

/** The devices of the user with their sessions: rename or forget a device, sign out one session, or sign out everywhere. */
export class DevicesMachine extends ActionMachine<DevicesView, DevicesState> {
  constructor(private readonly props: () => DevicesProps) {
    super({ failed: false, busy: undefined, status: undefined, forgetting: undefined, endingAll: false, editing: undefined, name: '' }, () => props().t);
  }

  protected fetch(): Promise<DevicesView> {
    return this.props().client.devices();
  }

  edit(device: DeviceRow | undefined): void {
    this.set(device === undefined ? { editing: undefined } : { name: device.name ?? '', editing: device.id });
  }

  setName(name: string): void {
    this.set({ name });
  }

  askForget(forgetting: DeviceRow | undefined): void {
    this.set({ forgetting });
  }

  askEndAll(endingAll: boolean): void {
    this.set({ endingAll });
  }

  rename(d: DeviceRow): Promise<void> {
    return this.act(`rename:${d.id}`, async () => {
      const name = this.state().name;
      await this.props().client.renameDevice(d.id, name);
      const label = name.trim() === '' ? null : name.trim();
      this.set({ editing: undefined });
      this.change((v) => ({ ...v, devices: v.devices.map((x) => (x.id === d.id ? { ...x, name: label } : x)) }));
    });
  }

  /** Forgets the device of the forget dialog. */
  forget(): Promise<void> {
    const d = this.state().forgetting;
    if (d === undefined) return Promise.resolve();
    return this.act(`forget:${d.id}`, async () => {
      this.set({ forgetting: undefined });
      await this.props().client.forgetDevice(d.id);
      this.change((v) => ({ ...v, devices: v.devices.filter((x) => x.id !== d.id) }));
      this.showStatus(this.t('auth.devices.forgotten'));
    });
  }

  endAll(): Promise<void> {
    return this.act('end-all', async () => {
      this.set({ endingAll: false });
      const { client, onSignedOut } = this.props();
      await client.endAllSessions();
      (onSignedOut ?? (() => navigate('/')))();
    });
  }

  endSession(s: SessionRow): Promise<void> {
    return this.act(`end:${s.id}`, async () => {
      await this.props().client.revokeSession(s.id);
      const keep = (list: SessionRow[]) => list.filter((x) => x.id !== s.id);
      this.change((v) => ({ ...v, devices: v.devices.map((d) => ({ ...d, sessions: keep(d.sessions) })), unassigned: keep(v.unassigned) }));
      this.showStatus(this.t('auth.devices.sessionEnded'));
    });
  }
}

export type ConnectedAccountsClient = Pick<AuthClient, 'identities' | 'unlink' | 'startLink'>;

export interface ConnectedAccountsProps {
  client: ConnectedAccountsClient;
  t?: AuthTranslate;
  /** The providers that the user can connect, for example `['google', 'telegram']`. */
  connect?: string[];
  /** Where a link start goes. Default: open the redirect or the URL. */
  onStarted?: (provider: string, start: { redirect?: string; url?: string; sent?: boolean }) => void;
}

export interface ConnectedState extends ActionState<IdentityRow[]> {
  /** The provider whose removal waits for the step-up code. */
  asking: string | undefined;
  code: string;
}

/** The providers of `connect` that the account has not connected yet. */
export function connectable(connect: string[] | undefined, rows: IdentityRow[]): string[] {
  return (connect ?? []).filter((p) => !rows.some((r) => r.provider === p));
}

/** The sign-in methods of the account: remove one (never the last, with the step-up) or connect another. */
export class ConnectedAccountsMachine extends ActionMachine<IdentityRow[], ConnectedState> {
  constructor(private readonly props: () => ConnectedAccountsProps) {
    super({ failed: false, busy: undefined, status: undefined, asking: undefined, code: '' }, () => props().t);
  }

  protected fetch(): Promise<IdentityRow[]> {
    return this.props().client.identities();
  }

  setCode(code: string): void {
    this.set({ code });
  }

  cancel(): void {
    this.set({ asking: undefined });
  }

  /** Sends the step-up code of the dialog. */
  stepUp(): Promise<void> {
    const { asking, code } = this.state();
    return asking === undefined ? Promise.resolve() : this.remove(asking, code.trim());
  }

  async remove(provider: string, secondFactor?: string): Promise<void> {
    this.set({ busy: provider, error: undefined, status: undefined });
    try {
      await this.props().client.unlink(provider, secondFactor);
      this.set({ asking: undefined, code: '' });
      this.change((rows) => rows.filter((r) => r.provider !== provider));
      this.showStatus(this.t('auth.identities.removed'));
    } catch (err) {
      if (err instanceof AuthUiError && err.code === 'auth.step-up.required') this.set({ asking: provider });
      else this.fail(err);
    } finally {
      this.set({ busy: undefined });
    }
  }

  async start(provider: string): Promise<void> {
    this.set({ busy: `connect:${provider}` });
    const { client, onStarted } = this.props();
    try {
      const started = await client.startLink(provider);
      (onStarted ?? ((_p, s) => navigate(s.redirect ?? s.url ?? '/')))(provider, started);
    } catch (err) {
      this.fail(err);
    } finally {
      this.set({ busy: undefined });
    }
  }
}

export type LinkConfirmClient = Pick<AuthClient, 'peekLink' | 'confirmLink'>;

export interface LinkConfirmProps {
  client: LinkConfirmClient;
  /** The link token of the URL. */
  token: string;
  t?: AuthTranslate;
  /** Called after the confirm. Default: go to `/`. */
  onDone?: (result: LinkResult) => void;
}

const PEEK_KEYS: Record<string, string> = {
  merged: 'auth.linkConfirm.merged',
  switched: 'auth.linkConfirm.switched',
  'sign-in': 'auth.linkConfirm.signIn',
  nothing: 'auth.linkConfirm.nothing',
  refuse: 'auth.linkConfirm.refused',
};

export interface LinkConfirmState extends Loaded<LinkPeek> {
  busy: boolean;
  done: boolean;
}

/** The sentence of a link peek, with the masked target account. */
export function peekText(t: AuthTranslate, p: LinkPeek): string {
  return t(PEEK_KEYS[p.action] ?? 'auth.linkConfirm.nothing', { name: p.target?.displayName || p.target?.email || '' });
}

/** True when the user can confirm the link. */
export function canConfirm(s: Pick<LinkConfirmState, 'done'>, p: LinkPeek): boolean {
  return !s.done && p.action !== 'refuse' && p.action !== 'nothing';
}

/** What a link joins, with the masked target account, then a confirm button. */
export class LinkConfirmMachine extends LoadMachine<LinkPeek, LinkConfirmState> {
  constructor(private readonly props: () => LinkConfirmProps) {
    super({ failed: false, busy: false, done: false }, () => props().t);
  }

  protected fetch(): Promise<LinkPeek> {
    return this.props().client.peekLink(this.props().token);
  }

  async confirm(): Promise<void> {
    this.set({ busy: true, error: undefined });
    const { client, token, onDone } = this.props();
    try {
      const result = await client.confirmLink(token);
      this.set({ done: true });
      (onDone ?? (() => navigate('/')))(result);
    } catch (err) {
      this.fail(err);
    } finally {
      this.set({ busy: false });
    }
  }
}

export type AccountSwitcherClient = Pick<AuthClient, 'accounts' | 'useAccount'>;

export interface AccountSwitcherProps {
  client: AccountSwitcherClient;
  t?: AuthTranslate;
  /** Called after a switch. Default: go to `/`. */
  onSwitched?: (userId: string) => void;
}

/** The name of an account row: the display name, else the email, else the id. */
export function accountName(row: AccountRow): string {
  return row.displayName || row.email || row.userId;
}

/** The signed-in accounts of this browser, when several accounts are on; switch to another. */
export class AccountSwitcherMachine extends ActionMachine<AccountRow[]> {
  constructor(private readonly props: () => AccountSwitcherProps) {
    super({ failed: false, busy: undefined, status: undefined }, () => props().t);
  }

  protected fetch(): Promise<AccountRow[]> {
    return this.props().client.accounts();
  }

  async use(row: AccountRow): Promise<void> {
    this.set({ busy: row.userId });
    const { client, onSwitched } = this.props();
    try {
      await client.useAccount(row.userId);
      (onSwitched ?? (() => navigate('/')))(row.userId);
    } catch (err) {
      this.fail(err);
    } finally {
      this.set({ busy: undefined });
    }
  }
}

export type SecurityActivityClient = Pick<AuthClient, 'activity'>;

export interface SecurityActivityProps {
  client: SecurityActivityClient;
  /** A time zone that overrides the user's zone of the activity answer. */
  timezone?: string;
  locale?: string;
  t?: AuthTranslate;
}

/** The user's own security events, newest first, with the place and the time in the user's zone. */
export class SecurityActivityMachine extends LoadMachine<ActivityView, Loaded<ActivityView>> {
  constructor(private readonly props: () => SecurityActivityProps) {
    super({ failed: false }, () => props().t);
  }

  protected fetch(): Promise<ActivityView> {
    return this.props().client.activity();
  }
}
