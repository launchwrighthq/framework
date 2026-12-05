/** @jsxImportSource solid-js */
// The Solid views of one account across devices. The machines of
// `../machines/account.mts` hold the state and the rules. Times show in the user's time zone.
import { Badge, Button, Dialog, Input } from '@launchwrighthq/ui/solid';
import { For, Show, type JSX } from 'solid-js';
import type { SessionRow } from '../client.mts';
import { accountName, AccountSwitcherMachine, type AccountSwitcherProps, canConfirm, connectable, ConnectedAccountsMachine, type ConnectedAccountsProps, DevicesMachine, type DevicesProps, LinkConfirmMachine, type LinkConfirmProps, peekText, SecurityActivityMachine, type SecurityActivityProps } from '../machines/account.mts';
import { isLoading } from '../machines/machine.mts';
import type { AuthTranslate } from '../messages.mts';
import { activityKey, deviceTitle, formatWhen, placeLine, sessionZone } from '../screens.mts';
import { Alert, bindMachine, DialogActions, Heading, Loading, Status } from './parts.tsx';

export type { AccountSwitcherClient, AccountSwitcherProps, ConnectedAccountsClient, ConnectedAccountsProps, DevicesClient, DevicesProps, LinkConfirmClient, LinkConfirmProps } from '../machines/account.mts';
export type { SecurityActivityClient, SecurityActivityProps } from '../machines/account.mts';

/** One session in the Devices screen: place, time zone, last use, and "Sign out" for another session. */
function DeviceSession(props: { session: SessionRow; device: string; name?: string; when: (iso: string) => string; t: AuthTranslate; busy: boolean; onEnd: () => void }): JSX.Element {
  const t = props.t;
  const s = () => props.session;
  return (
    <li class="lw-auth__session">
      <div class="lw-auth__session-meta">
        <Show when={props.name}>{(name) => <span class="lw-auth__session-name">{name()}</span>}</Show>
        <Show when={s().current}>
          <Badge tone="primary">{t('auth.sessions.current')}</Badge>
        </Show>
        <Show when={placeLine(s()) !== ''}>
          <span>{placeLine(s())}</span>
        </Show>
        <Show when={sessionZone(s())}>{(zone) => <span>{t('auth.devices.zone', { zone: zone() })}</span>}</Show>
        <span>{t('auth.devices.lastSeen', { when: props.when(s().lastSeenAt) })}</span>
      </div>
      <Show when={!s().current}>
        <Button variant="secondary" size="sm" aria-label={t('auth.devices.endSessionLabel', { device: props.device, when: props.when(s().lastSeenAt) })} disabled={props.busy} onClick={() => props.onEnd()}>
          {t('auth.devices.endSession')}
        </Button>
      </Show>
    </li>
  );
}

/** The devices of the user with their sessions: rename or forget a device, sign out one session, or sign out everywhere. */
export function Devices(props: DevicesProps): JSX.Element {
  const m = new DevicesMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  const when = (iso: string) => formatWhen(iso, s.data?.timezone, props.locale);
  const busy = () => s.busy !== undefined;
  return (
    <div class="lw-auth" aria-busy={isLoading(s) ? 'true' : undefined}>
      <Heading>{t('auth.devices.title')}</Heading>
      <p class="lw-auth__intro">{t('auth.devices.intro')}</p>
      <Status text={isLoading(s) ? t('auth.common.loading') : s.status} />
      <Alert text={s.error} />
      <Show when={s.failed}>
        <Button onClick={() => void m.run()}>{t('auth.common.retry')}</Button>
      </Show>
      <Loading show={isLoading(s)} />
      <Show when={s.data}>
        {(v) => (
          <>
            <p class="lw-auth__intro">{t('auth.devices.timezone', { zone: v().timezone })}</p>
            <ul class="lw-auth__sessions" aria-label={t('auth.devices.title')}>
              <For each={v().devices}>
                {(d) => (
                  <li class="lw-auth__session">
                    <div class="lw-auth__session-meta">
                      <span class="lw-auth__session-name">{deviceTitle(d, t)}</span>
                      <Show when={d.current}>
                        <Badge tone="primary">{t('auth.devices.current')}</Badge>
                      </Show>
                      <Show when={placeLine({ place: d.lastPlace }) !== ''}>
                        <span>{placeLine({ place: d.lastPlace })}</span>
                      </Show>
                      <Show when={d.timezone}>{(zone) => <span>{t('auth.devices.zone', { zone: zone() })}</span>}</Show>
                      <span>{t('auth.devices.lastSeen', { when: when(d.lastSeenAt) })}</span>
                      <span>{t('auth.devices.sessions', { count: d.sessions.length })}</span>
                    </div>
                    <Show when={d.sessions.length > 0}>
                      <ul class="lw-auth__sessions" aria-label={t('auth.devices.sessionsOf', { device: deviceTitle(d, t) })}>
                        <For each={d.sessions}>{(x) => <DeviceSession session={x} device={deviceTitle(d, t)} when={when} t={t} busy={busy()} onEnd={() => void m.endSession(x)} />}</For>
                      </ul>
                    </Show>
                    <Show
                      when={s.editing === d.id}
                      fallback={
                        <div class="lw-auth__actions">
                          <Button variant="secondary" size="sm" disabled={busy()} onClick={() => m.edit(d)}>
                            {t('auth.devices.rename')}
                          </Button>
                          <Show when={!d.current}>
                            <Button variant="secondary" size="sm" aria-label={t('auth.devices.forgetLabel', { device: deviceTitle(d, t) })} disabled={busy()} onClick={() => m.askForget(d)}>
                              {t('auth.devices.forget')}
                            </Button>
                          </Show>
                        </div>
                      }
                    >
                      <form
                        class="lw-auth__form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void m.rename(d);
                        }}
                      >
                        <Input label={t('auth.devices.renameLabel', { device: deviceTitle(d, t) })} value={s.name} maxLength={60} onInput={(e) => m.setName(e.currentTarget.value)} />
                        <div class="lw-auth__actions">
                          <Button type="submit" size="sm" loading={s.busy === `rename:${d.id}`}>
                            {t('auth.devices.save')}
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => m.edit(undefined)}>
                            {t('auth.common.cancel')}
                          </Button>
                        </div>
                      </form>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
            <Show when={v().unassigned.length > 0}>
              <p class="lw-auth__intro">{t('auth.devices.other')}</p>
              <ul class="lw-auth__sessions" aria-label={t('auth.devices.other')}>
                <For each={v().unassigned}>
                  {(x) => {
                    const name = x.place.device ?? t('auth.sessions.unknownDevice');
                    return <DeviceSession session={x} device={name} name={name} when={when} t={t} busy={busy()} onEnd={() => void m.endSession(x)} />;
                  }}
                </For>
              </ul>
            </Show>
            <Button variant="danger" disabled={busy()} onClick={() => m.askEndAll(true)}>
              {t('auth.devices.endAll')}
            </Button>
          </>
        )}
      </Show>
      <Dialog open={s.forgetting !== undefined} onClose={() => m.askForget(undefined)} title={t('auth.devices.forgetTitle')} description={t('auth.devices.forgetIntro')}>
        <DialogActions label={t('auth.devices.forget')} cancel={t('auth.common.cancel')} danger onAction={() => void m.forget()} onCancel={() => m.askForget(undefined)} />
      </Dialog>
      <Dialog open={s.endingAll} onClose={() => m.askEndAll(false)} title={t('auth.devices.endAllTitle')} description={t('auth.devices.endAllIntro')}>
        <DialogActions label={t('auth.devices.endAll')} cancel={t('auth.common.cancel')} danger loading={s.busy === 'end-all'} onAction={() => void m.endAll()} onCancel={() => m.askEndAll(false)} />
      </Dialog>
    </div>
  );
}

/** The sign-in methods of the account: remove one (never the last, with the step-up) or connect another. */
export function ConnectedAccounts(props: ConnectedAccountsProps): JSX.Element {
  const m = new ConnectedAccountsMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  return (
    <div class="lw-auth" aria-busy={isLoading(s) ? 'true' : undefined}>
      <Heading>{t('auth.identities.title')}</Heading>
      <p class="lw-auth__intro">{t('auth.identities.intro')}</p>
      <Status text={isLoading(s) ? t('auth.common.loading') : s.status} />
      <Alert text={s.error} />
      <Show when={s.failed}>
        <Button onClick={() => void m.run()}>{t('auth.common.retry')}</Button>
      </Show>
      <Loading show={isLoading(s)} />
      <Show when={s.data}>
        {(rows) => (
          <>
            <ul class="lw-auth__sessions" aria-label={t('auth.identities.title')}>
              <For each={rows()}>
                {(row) => (
                  <li class="lw-auth__session">
                    <div class="lw-auth__session-meta">
                      <span class="lw-auth__session-name">{row.provider}</span>
                      <Show when={row.email !== null}>
                        <span>{row.email}</span>
                      </Show>
                      <Show when={row.emailVerified}>
                        <Badge tone="tertiary">{t('auth.identities.verified')}</Badge>
                      </Show>
                    </div>
                    <Show when={rows().length > 1} fallback={<p class="lw-auth__intro">{t('auth.identities.last')}</p>}>
                      <Button
                        variant="secondary"
                        size="sm"
                        aria-label={t('auth.identities.removeLabel', { provider: row.provider })}
                        loading={s.busy === row.provider}
                        disabled={s.busy !== undefined}
                        onClick={() => void m.remove(row.provider)}
                      >
                        {t('auth.identities.remove')}
                      </Button>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
            <div class="lw-auth__actions">
              <For each={connectable(props.connect, rows())}>
                {(provider) => (
                  <Button variant="secondary" loading={s.busy === `connect:${provider}`} disabled={s.busy !== undefined} onClick={() => void m.start(provider)}>
                    {t('auth.identities.connect', { provider })}
                  </Button>
                )}
              </For>
            </div>
          </>
        )}
      </Show>
      <Dialog open={s.asking !== undefined} onClose={() => m.cancel()} title={t('auth.identities.title')} description={t('auth.identities.stepUp')}>
        <form
          class="lw-auth__form"
          onSubmit={(e) => {
            e.preventDefault();
            void m.stepUp();
          }}
        >
          <Input label={t('auth.identities.stepUpCode')} inputMode="numeric" autocomplete="one-time-code" value={s.code} onInput={(e) => m.setCode(e.currentTarget.value)} />
          <DialogActions label={t('auth.identities.stepUpSubmit')} cancel={t('auth.common.cancel')} submit loading={s.busy !== undefined} onCancel={() => m.cancel()} />
        </form>
      </Dialog>
    </div>
  );
}

/** What a link joins, with the masked target account, then a confirm button. */
export function LinkConfirm(props: LinkConfirmProps): JSX.Element {
  const m = new LinkConfirmMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  return (
    <div class="lw-auth" aria-busy={isLoading(s) ? 'true' : undefined}>
      <Heading>{t('auth.linkConfirm.title')}</Heading>
      <Status text={isLoading(s) ? t('auth.common.loading') : s.done ? t('auth.linkConfirm.done') : undefined} />
      <Alert text={s.error} />
      <Loading show={isLoading(s)} />
      <Show when={s.data}>
        {(p) => (
          <>
            <p class="lw-auth__intro">{peekText(t, p())}</p>
            <Show when={canConfirm(s, p())}>
              <Button loading={s.busy} onClick={() => void m.confirm()}>
                {t('auth.linkConfirm.confirm')}
              </Button>
            </Show>
          </>
        )}
      </Show>
    </div>
  );
}

/** The signed-in accounts of this browser, when several accounts are on; switch to another. */
export function AccountSwitcher(props: AccountSwitcherProps): JSX.Element {
  const m = new AccountSwitcherMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  return (
    <div class="lw-auth" aria-busy={isLoading(s) ? 'true' : undefined}>
      <Heading>{t('auth.accounts.title')}</Heading>
      <Alert text={s.error} />
      <Loading show={isLoading(s)} />
      <ul class="lw-auth__sessions" aria-label={t('auth.accounts.title')}>
        <For each={s.data ?? []}>
          {(row) => (
            <li class="lw-auth__session">
              <div class="lw-auth__session-meta">
                <span class="lw-auth__session-name">{accountName(row)}</span>
                <Show when={row.email !== null && row.displayName !== ''}>
                  <span>{row.email}</span>
                </Show>
              </div>
              <Show when={!row.current} fallback={<Badge tone="primary">{t('auth.accounts.current')}</Badge>}>
                <Button variant="secondary" size="sm" aria-label={t('auth.accounts.useLabel', { name: accountName(row) })} loading={s.busy === row.userId} onClick={() => void m.use(row)}>
                  {t('auth.accounts.use')}
                </Button>
              </Show>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}

/** The user's own security events, newest first, with the place and the time in the user's zone. */
export function SecurityActivity(props: SecurityActivityProps): JSX.Element {
  const m = new SecurityActivityMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  const zone = () => props.timezone ?? s.data?.timezone;
  return (
    <div class="lw-auth" aria-busy={isLoading(s) ? 'true' : undefined}>
      <Heading>{t('auth.activity.title')}</Heading>
      <p class="lw-auth__intro">{t('auth.activity.intro')}</p>
      <Alert text={s.error} />
      <Show when={s.failed}>
        <Button onClick={() => void m.run()}>{t('auth.common.retry')}</Button>
      </Show>
      <Loading show={isLoading(s)} />
      <Show when={s.data?.events}>
        {(rows) => (
          <Show when={rows().length > 0} fallback={<p class="lw-auth__intro">{t('auth.activity.empty')}</p>}>
            <ul class="lw-auth__sessions" aria-label={t('auth.activity.title')}>
              <For each={rows()}>
                {(row) => (
                  <li class="lw-auth__session">
                    <div class="lw-auth__session-meta">
                      <span class="lw-auth__session-name">{t(activityKey(row.kind))}</span>
                      <span>{formatWhen(row.at, zone(), props.locale)}</span>
                      <Show when={placeLine(row) !== ''}>
                        <span>{placeLine(row)}</span>
                      </Show>
                    </div>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        )}
      </Show>
    </div>
  );
}
