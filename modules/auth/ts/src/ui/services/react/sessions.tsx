/** @jsxImportSource react */
// The React views of the sessions screen and the impersonation banner. The machines of
// `../machines/sessions.mts` hold the state and the rules.
import { Badge, Button, Dialog } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useRef } from 'react';
import { isLoading } from '../machines/machine.mts';
import { ImpersonationMachine, type ImpersonationBannerProps, otherSessions, SessionsMachine, type SessionsProps } from '../machines/sessions.mts';
import { deviceLabel, formatWhen, placeLine, sessionZone } from '../screens.mts';
import { Alert, DialogActions, Heading, Loading, Status, useMachine } from './parts.tsx';

export type { ImpersonationBannerProps, ImpersonationClient, SessionsClient, SessionsProps } from '../machines/sessions.mts';

/** The live sessions with place, time zone and device; revoke one, or all others after a confirmation. Times show in the user's zone. */
export function Sessions(props: SessionsProps): ReactNode {
  const m = useMachine(props, (p) => new SessionsMachine(p));
  const s = m.state();
  const { busy, confirm, data, error, failed, focusTick, status } = s;
  const t = m.t;
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (focusTick > 0) heading.current?.focus();
  }, [focusTick]);

  const rows = data?.sessions;
  return (
    <div className="lw-auth" aria-busy={isLoading(s) ? 'true' : undefined}>
      <Heading ref={heading}>{t('auth.sessions.title')}</Heading>
      <p className="lw-auth__intro">{t('auth.sessions.intro')}</p>
      <Status text={isLoading(s) ? t('auth.common.loading') : status} />
      <Alert text={error} />
      {failed ? <Button onClick={() => void m.run()}>{t('auth.common.retry')}</Button> : null}
      <Loading show={isLoading(s)} />
      {rows !== undefined ? (
        <>
          <ul className="lw-auth__sessions" aria-label={t('auth.sessions.title')}>
            {rows.map((row) => (
              <li key={row.id} className="lw-auth__session">
                <div className="lw-auth__session-meta">
                  <span className="lw-auth__session-name">{deviceLabel(row, t)}</span>
                  {row.current ? <Badge tone="primary">{t('auth.sessions.current')}</Badge> : null}
                  {row.kind === 'impersonation' ? <Badge tone="tertiary">{t('auth.sessions.impersonation')}</Badge> : null}
                  {placeLine(row) !== '' ? <span>{placeLine(row)}</span> : null}
                  {sessionZone(row) !== undefined ? <span>{t('auth.sessions.zone', { zone: sessionZone(row) })}</span> : null}
                  <span>{t('auth.sessions.lastSeen', { when: formatWhen(row.lastSeenAt, data?.timezone, props.locale) })}</span>
                </div>
                {row.current ? null : (
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={t('auth.sessions.revokeLabel', { device: deviceLabel(row, t) })}
                    loading={busy === row.id}
                    disabled={busy !== undefined}
                    onClick={() => void m.revoke(row)}
                  >
                    {t('auth.sessions.revoke')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {otherSessions(data).length > 0 ? (
            <Button variant="danger" disabled={busy !== undefined} onClick={() => m.ask(true)}>
              {t('auth.sessions.revokeOthers')}
            </Button>
          ) : (
            <p className="lw-auth__intro">{t('auth.sessions.empty')}</p>
          )}
        </>
      ) : null}
      <Dialog open={confirm} onClose={() => m.ask(false)} title={t('auth.sessions.confirmTitle')} description={t('auth.sessions.confirmIntro')}>
        <DialogActions label={t('auth.sessions.revokeOthers')} cancel={t('auth.common.cancel')} danger loading={busy === 'others'} onAction={() => void m.revokeOthers()} onCancel={() => m.ask(false)} />
      </Dialog>
    </div>
  );
}

/** A banner while an operator acts as a user, with "Stop". It renders nothing for another session. */
export function ImpersonationBanner(props: ImpersonationBannerProps): ReactNode {
  const m = useMachine(props, (p) => new ImpersonationMachine(p));
  const { busy, error, session, stopped } = m.state();
  const t = m.t;
  if (session?.banner !== true) return null;
  return (
    <div className="lw-auth__banner" role="region" aria-label={t('auth.sessions.impersonation')}>
      <p role="status">{stopped ? t('auth.impersonation.stopped') : t('auth.impersonation.banner')}</p>
      <Alert text={error} />
      {stopped ? null : (
        <Button size="sm" variant="secondary" loading={busy} onClick={() => void m.stop()}>
          {t('auth.impersonation.stop')}
        </Button>
      )}
    </div>
  );
}
