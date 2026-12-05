/** @jsxImportSource react */
// The React views of one account across devices. The machines of
// `../machines/account.mts` hold the state and the rules. Times show in the user's time zone.
import { Badge, Button, Dialog, Input } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { SessionRow } from '../client.mts';
import {
  accountName,
  AccountSwitcherMachine,
  type AccountSwitcherProps,
  canConfirm,
  connectable,
  ConnectedAccountsMachine,
  type ConnectedAccountsProps,
  DevicesMachine,
  type DevicesProps,
  LinkConfirmMachine,
  type LinkConfirmProps,
  peekText,
  SecurityActivityMachine,
  type SecurityActivityProps,
} from '../machines/account.mts';
import { isLoading } from '../machines/machine.mts';
import type { AuthTranslate } from '../messages.mts';
import { activityKey, deviceTitle, formatWhen, placeLine, sessionZone } from '../screens.mts';
import { Alert, DialogActions, Heading, Loading, Status, useMachine } from './parts.tsx';

export type {
  AccountSwitcherClient,
  AccountSwitcherProps,
  ConnectedAccountsClient,
  ConnectedAccountsProps,
  DevicesClient,
  DevicesProps,
  LinkConfirmClient,
  LinkConfirmProps,
  SecurityActivityClient,
  SecurityActivityProps,
} from '../machines/account.mts';

/** One session in the Devices screen: place, time zone, last use, and "Sign out" for another session. */
function DeviceSession(props: { session: SessionRow; device: string; name?: string; when: (iso: string) => string; t: AuthTranslate; busy: boolean; onEnd: () => void }): ReactNode {
  const { session: s, t } = props;
  const zone = sessionZone(s);
  return (
    <li className="lw-auth__session">
      <div className="lw-auth__session-meta">
        {props.name !== undefined ? <span className="lw-auth__session-name">{props.name}</span> : null}
        {s.current ? <Badge tone="primary">{t('auth.sessions.current')}</Badge> : null}
        {placeLine(s) !== '' ? <span>{placeLine(s)}</span> : null}
        {zone !== undefined ? <span>{t('auth.devices.zone', { zone })}</span> : null}
        <span>{t('auth.devices.lastSeen', { when: props.when(s.lastSeenAt) })}</span>
      </div>
      {s.current ? null : (
        <Button variant="secondary" size="sm" aria-label={t('auth.devices.endSessionLabel', { device: props.device, when: props.when(s.lastSeenAt) })} disabled={props.busy} onClick={props.onEnd}>
          {t('auth.devices.endSession')}
        </Button>
      )}
    </li>
  );
}

/** The devices of the user with their sessions: rename or forget a device, sign out one session, or sign out everywhere. */
export function Devices(props: DevicesProps): ReactNode {
  const m = useMachine(props, (p) => new DevicesMachine(p));
  const s = m.state();
  const { busy, data, editing, endingAll, error, failed, forgetting, name, status } = s;
  const t = m.t;
  const when = (iso: string) => formatWhen(iso, data?.timezone, props.locale);
  const locked = busy !== undefined;
  const v = data;
  return (
    <div className="lw-auth" aria-busy={isLoading(s) ? 'true' : undefined}>
      <Heading>{t('auth.devices.title')}</Heading>
      <p className="lw-auth__intro">{t('auth.devices.intro')}</p>
      <Status text={isLoading(s) ? t('auth.common.loading') : status} />
      <Alert text={error} />
      {failed ? <Button onClick={() => void m.run()}>{t('auth.common.retry')}</Button> : null}
      <Loading show={isLoading(s)} />
      {v !== undefined ? (
        <>
          <p className="lw-auth__intro">{t('auth.devices.timezone', { zone: v.timezone })}</p>
          <ul className="lw-auth__sessions" aria-label={t('auth.devices.title')}>
            {v.devices.map((d) => (
              <li key={d.id} className="lw-auth__session">
                <div className="lw-auth__session-meta">
                  <span className="lw-auth__session-name">{deviceTitle(d, t)}</span>
                  {d.current ? <Badge tone="primary">{t('auth.devices.current')}</Badge> : null}
                  {placeLine({ place: d.lastPlace }) !== '' ? <span>{placeLine({ place: d.lastPlace })}</span> : null}
                  {d.timezone !== null ? <span>{t('auth.devices.zone', { zone: d.timezone })}</span> : null}
                  <span>{t('auth.devices.lastSeen', { when: when(d.lastSeenAt) })}</span>
                  <span>{t('auth.devices.sessions', { count: d.sessions.length })}</span>
                </div>
                {d.sessions.length > 0 ? (
                  <ul className="lw-auth__sessions" aria-label={t('auth.devices.sessionsOf', { device: deviceTitle(d, t) })}>
                    {d.sessions.map((x) => (
                      <DeviceSession key={x.id} session={x} device={deviceTitle(d, t)} when={when} t={t} busy={locked} onEnd={() => void m.endSession(x)} />
                    ))}
                  </ul>
                ) : null}
                {editing === d.id ? (
                  <form
                    className="lw-auth__form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void m.rename(d);
                    }}
                  >
                    <Input label={t('auth.devices.renameLabel', { device: deviceTitle(d, t) })} value={name} maxLength={60} onChange={(e) => m.setName(e.currentTarget.value)} />
                    <div className="lw-auth__actions">
                      <Button type="submit" size="sm" loading={busy === `rename:${d.id}`}>
                        {t('auth.devices.save')}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => m.edit(undefined)}>
                        {t('auth.common.cancel')}
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className="lw-auth__actions">
                    <Button variant="secondary" size="sm" disabled={locked} onClick={() => m.edit(d)}>
                      {t('auth.devices.rename')}
                    </Button>
                    {d.current ? null : (
                      <Button variant="secondary" size="sm" aria-label={t('auth.devices.forgetLabel', { device: deviceTitle(d, t) })} disabled={locked} onClick={() => m.askForget(d)}>
                        {t('auth.devices.forget')}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {v.unassigned.length > 0 ? (
            <>
              <p className="lw-auth__intro">{t('auth.devices.other')}</p>
              <ul className="lw-auth__sessions" aria-label={t('auth.devices.other')}>
                {v.unassigned.map((x) => {
                  const label = x.place.device ?? t('auth.sessions.unknownDevice');
                  return <DeviceSession key={x.id} session={x} device={label} name={label} when={when} t={t} busy={locked} onEnd={() => void m.endSession(x)} />;
                })}
              </ul>
            </>
          ) : null}
          <Button variant="danger" disabled={locked} onClick={() => m.askEndAll(true)}>
            {t('auth.devices.endAll')}
          </Button>
        </>
      ) : null}
      <Dialog open={forgetting !== undefined} onClose={() => m.askForget(undefined)} title={t('auth.devices.forgetTitle')} description={t('auth.devices.forgetIntro')}>
        <DialogActions label={t('auth.devices.forget')} cancel={t('auth.common.cancel')} danger onAction={() => void m.forget()} onCancel={() => m.askForget(undefined)} />
      </Dialog>
      <Dialog open={endingAll} onClose={() => m.askEndAll(false)} title={t('auth.devices.endAllTitle')} description={t('auth.devices.endAllIntro')}>
        <DialogActions label={t('auth.devices.endAll')} cancel={t('auth.common.cancel')} danger loading={busy === 'end-all'} onAction={() => void m.endAll()} onCancel={() => m.askEndAll(false)} />
      </Dialog>
    </div>
  );
}

/** The sign-in methods of the account: remove one (never the last, with the step-up) or connect another. */
export function ConnectedAccounts(props: ConnectedAccountsProps): ReactNode {
  const m = useMachine(props, (p) => new ConnectedAccountsMachine(p));
  const s = m.state();
  const { asking, busy, code, data, error, failed, status } = s;
  const t = m.t;
  const rows = data;
  return (
    <div className="lw-auth" aria-busy={isLoading(s) ? 'true' : undefined}>
      <Heading>{t('auth.identities.title')}</Heading>
      <p className="lw-auth__intro">{t('auth.identities.intro')}</p>
      <Status text={isLoading(s) ? t('auth.common.loading') : status} />
      <Alert text={error} />
      {failed ? <Button onClick={() => void m.run()}>{t('auth.common.retry')}</Button> : null}
      <Loading show={isLoading(s)} />
      {rows !== undefined ? (
        <>
          <ul className="lw-auth__sessions" aria-label={t('auth.identities.title')}>
            {rows.map((row) => (
              <li key={row.provider} className="lw-auth__session">
                <div className="lw-auth__session-meta">
                  <span className="lw-auth__session-name">{row.provider}</span>
                  {row.email !== null ? <span>{row.email}</span> : null}
                  {row.emailVerified ? <Badge tone="tertiary">{t('auth.identities.verified')}</Badge> : null}
                </div>
                {rows.length > 1 ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={t('auth.identities.removeLabel', { provider: row.provider })}
                    loading={busy === row.provider}
                    disabled={busy !== undefined}
                    onClick={() => void m.remove(row.provider)}
                  >
                    {t('auth.identities.remove')}
                  </Button>
                ) : (
                  <p className="lw-auth__intro">{t('auth.identities.last')}</p>
                )}
              </li>
            ))}
          </ul>
          <div className="lw-auth__actions">
            {connectable(props.connect, rows).map((provider) => (
              <Button key={provider} variant="secondary" loading={busy === `connect:${provider}`} disabled={busy !== undefined} onClick={() => void m.start(provider)}>
                {t('auth.identities.connect', { provider })}
              </Button>
            ))}
          </div>
        </>
      ) : null}
      <Dialog open={asking !== undefined} onClose={() => m.cancel()} title={t('auth.identities.title')} description={t('auth.identities.stepUp')}>
        <form
          className="lw-auth__form"
          onSubmit={(e) => {
            e.preventDefault();
            void m.stepUp();
          }}
        >
          <Input label={t('auth.identities.stepUpCode')} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => m.setCode(e.currentTarget.value)} />
          <DialogActions label={t('auth.identities.stepUpSubmit')} cancel={t('auth.common.cancel')} submit loading={busy !== undefined} onCancel={() => m.cancel()} />
        </form>
      </Dialog>
    </div>
  );
}

/** What a link joins, with the masked target account, then a confirm button. */
export function LinkConfirm(props: LinkConfirmProps): ReactNode {
  const m = useMachine(props, (p) => new LinkConfirmMachine(p));
  const s = m.state();
  const { busy, data, done, error } = s;
  const t = m.t;
  const p = data;
  return (
    <div className="lw-auth" aria-busy={isLoading(s) ? 'true' : undefined}>
      <Heading>{t('auth.linkConfirm.title')}</Heading>
      <Status text={isLoading(s) ? t('auth.common.loading') : done ? t('auth.linkConfirm.done') : undefined} />
      <Alert text={error} />
      <Loading show={isLoading(s)} />
      {p !== undefined ? (
        <>
          <p className="lw-auth__intro">{peekText(t, p)}</p>
          {canConfirm(s, p) ? (
            <Button loading={busy} onClick={() => void m.confirm()}>
              {t('auth.linkConfirm.confirm')}
            </Button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** The signed-in accounts of this browser, when several accounts are on; switch to another. */
export function AccountSwitcher(props: AccountSwitcherProps): ReactNode {
  const m = useMachine(props, (p) => new AccountSwitcherMachine(p));
  const s = m.state();
  const { busy, data, error } = s;
  const t = m.t;
  return (
    <div className="lw-auth" aria-busy={isLoading(s) ? 'true' : undefined}>
      <Heading>{t('auth.accounts.title')}</Heading>
      <Alert text={error} />
      <Loading show={isLoading(s)} />
      <ul className="lw-auth__sessions" aria-label={t('auth.accounts.title')}>
        {(data ?? []).map((row) => (
          <li key={row.userId} className="lw-auth__session">
            <div className="lw-auth__session-meta">
              <span className="lw-auth__session-name">{accountName(row)}</span>
              {row.email !== null && row.displayName !== '' ? <span>{row.email}</span> : null}
            </div>
            {row.current ? (
              <Badge tone="primary">{t('auth.accounts.current')}</Badge>
            ) : (
              <Button variant="secondary" size="sm" aria-label={t('auth.accounts.useLabel', { name: accountName(row) })} loading={busy === row.userId} onClick={() => void m.use(row)}>
                {t('auth.accounts.use')}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The user's own security events, newest first, with the place and the time in the user's zone. */
export function SecurityActivity(props: SecurityActivityProps): ReactNode {
  const m = useMachine(props, (p) => new SecurityActivityMachine(p));
  const s = m.state();
  const { data, error, failed } = s;
  const t = m.t;
  const rows = data?.events;
  const zone = props.timezone ?? data?.timezone;
  return (
    <div className="lw-auth" aria-busy={isLoading(s) ? 'true' : undefined}>
      <Heading>{t('auth.activity.title')}</Heading>
      <p className="lw-auth__intro">{t('auth.activity.intro')}</p>
      <Alert text={error} />
      {failed ? <Button onClick={() => void m.run()}>{t('auth.common.retry')}</Button> : null}
      <Loading show={isLoading(s)} />
      {rows !== undefined ? (
        rows.length > 0 ? (
          <ul className="lw-auth__sessions" aria-label={t('auth.activity.title')}>
            {rows.map((row) => (
              <li key={row.id} className="lw-auth__session">
                <div className="lw-auth__session-meta">
                  <span className="lw-auth__session-name">{t(activityKey(row.kind))}</span>
                  <span>{formatWhen(row.at, zone, props.locale)}</span>
                  {placeLine(row) !== '' ? <span>{placeLine(row)}</span> : null}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="lw-auth__intro">{t('auth.activity.empty')}</p>
        )
      ) : null}
    </div>
  );
}
