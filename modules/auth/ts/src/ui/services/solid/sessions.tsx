/** @jsxImportSource solid-js */
// The Solid views of the sessions screen and the impersonation banner. The machines of
// `../machines/sessions.mts` hold the state and the rules.
import { Badge, Button, Dialog } from '@launchwrighthq/ui/solid';
import { createEffect, For, on, Show, type JSX } from 'solid-js';
import { isLoading } from '../machines/machine.mts';
import { ImpersonationMachine, type ImpersonationBannerProps, otherSessions, SessionsMachine, type SessionsProps } from '../machines/sessions.mts';
import { deviceLabel, formatWhen, placeLine, sessionZone } from '../screens.mts';
import { Alert, bindMachine, DialogActions, Heading, Loading, Status } from './parts.tsx';

export type { ImpersonationBannerProps, ImpersonationClient, SessionsClient, SessionsProps } from '../machines/sessions.mts';

/** The live sessions with place, time zone and device; revoke one, or all others after a confirmation. Times show in the user's zone. */
export function Sessions(props: SessionsProps): JSX.Element {
  const m = new SessionsMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  let heading: HTMLHeadingElement | undefined;

  createEffect(on(() => s.focusTick, () => heading?.focus(), { defer: true }));

  return (
    <div class="lw-auth" aria-busy={isLoading(s) ? 'true' : undefined}>
      <Heading ref={(el) => (heading = el)}>{t('auth.sessions.title')}</Heading>
      <p class="lw-auth__intro">{t('auth.sessions.intro')}</p>
      <Status text={isLoading(s) ? t('auth.common.loading') : s.status} />
      <Alert text={s.error} />
      <Show when={s.failed}>
        <Button onClick={() => void m.run()}>{t('auth.common.retry')}</Button>
      </Show>
      <Loading show={isLoading(s)} />
      <Show when={s.data?.sessions}>
        {(list) => (
          <>
            <ul class="lw-auth__sessions" aria-label={t('auth.sessions.title')}>
              <For each={list()}>
                {(row) => (
                  <li class="lw-auth__session">
                    <div class="lw-auth__session-meta">
                      <span class="lw-auth__session-name">{deviceLabel(row, t)}</span>
                      <Show when={row.current}>
                        <Badge tone="primary">{t('auth.sessions.current')}</Badge>
                      </Show>
                      <Show when={row.kind === 'impersonation'}>
                        <Badge tone="tertiary">{t('auth.sessions.impersonation')}</Badge>
                      </Show>
                      <Show when={placeLine(row) !== ''}>
                        <span>{placeLine(row)}</span>
                      </Show>
                      <Show when={sessionZone(row)}>{(z) => <span>{t('auth.sessions.zone', { zone: z() })}</span>}</Show>
                      <span>{t('auth.sessions.lastSeen', { when: formatWhen(row.lastSeenAt, s.data?.timezone, props.locale) })}</span>
                    </div>
                    <Show when={!row.current}>
                      <Button
                        variant="secondary"
                        size="sm"
                        aria-label={t('auth.sessions.revokeLabel', { device: deviceLabel(row, t) })}
                        loading={s.busy === row.id}
                        disabled={s.busy !== undefined}
                        onClick={() => void m.revoke(row)}
                      >
                        {t('auth.sessions.revoke')}
                      </Button>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
            <Show when={otherSessions(s.data).length > 0} fallback={<p class="lw-auth__intro">{t('auth.sessions.empty')}</p>}>
              <Button variant="danger" disabled={s.busy !== undefined} onClick={() => m.ask(true)}>
                {t('auth.sessions.revokeOthers')}
              </Button>
            </Show>
          </>
        )}
      </Show>
      <Dialog open={s.confirm} onClose={() => m.ask(false)} title={t('auth.sessions.confirmTitle')} description={t('auth.sessions.confirmIntro')}>
        <DialogActions label={t('auth.sessions.revokeOthers')} cancel={t('auth.common.cancel')} danger loading={s.busy === 'others'} onAction={() => void m.revokeOthers()} onCancel={() => m.ask(false)} />
      </Dialog>
    </div>
  );
}

/** A banner while an operator acts as a user, with "Stop". It renders nothing for another session. */
export function ImpersonationBanner(props: ImpersonationBannerProps): JSX.Element {
  const m = new ImpersonationMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  return (
    <Show when={s.session?.banner === true}>
      <div class="lw-auth__banner" role="region" aria-label={t('auth.sessions.impersonation')}>
        <p role="status">{s.stopped ? t('auth.impersonation.stopped') : t('auth.impersonation.banner')}</p>
        <Alert text={s.error} />
        <Show when={!s.stopped}>
          <Button size="sm" variant="secondary" loading={s.busy} onClick={() => void m.stop()}>
            {t('auth.impersonation.stop')}
          </Button>
        </Show>
      </div>
    </Show>
  );
}
