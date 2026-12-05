/** @jsxImportSource react */
// The React views: ask for a password reset link, set a new password from the
// link, and accept an invite. The machines of `../machines/reset.mts` hold the state and the rules.
import { Button, Input } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import {
  InviteAcceptMachine,
  type InviteAcceptProps,
  PasswordResetConfirmMachine,
  type PasswordResetConfirmProps,
  PasswordResetMachine,
  type PasswordResetProps,
} from '../machines/reset.mts';
import { Alert, Heading, Status, useMachine } from './parts.tsx';

export type {
  InviteAcceptClient,
  InviteAcceptProps,
  PasswordResetClient,
  PasswordResetConfirmClient,
  PasswordResetConfirmProps,
  PasswordResetProps,
} from '../machines/reset.mts';

/** An email field that asks for a reset link. The answer never tells whether the account exists. */
export function PasswordReset(props: PasswordResetProps): ReactNode {
  const m = useMachine(props, (p) => new PasswordResetMachine(p));
  const { busy, done, error, value } = m.state();
  const t = m.t;
  return (
    <div className="lw-auth">
      <Heading>{t('auth.reset.title')}</Heading>
      <Status text={done ? t('auth.reset.sent') : undefined} />
      {done ? null : (
        <>
          <p className="lw-auth__intro">{t('auth.reset.intro')}</p>
          <form
            className="lw-auth__form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void m.run();
            }}
          >
            <Input label={t('auth.reset.email')} type="email" autoComplete="email" required value={value} error={error} onChange={(e) => m.setValue(e.currentTarget.value)} />
            <Button type="submit" loading={busy}>
              {t('auth.reset.send')}
            </Button>
          </form>
        </>
      )}
    </div>
  );
}

/** A new password from a reset link. Every session of the account ends. */
export function PasswordResetConfirm(props: PasswordResetConfirmProps): ReactNode {
  const m = useMachine(props, (p) => new PasswordResetConfirmMachine(p));
  const { busy, done, error, value } = m.state();
  const t = m.t;
  return (
    <div className="lw-auth">
      <Heading>{t('auth.reset.newTitle')}</Heading>
      <Status text={done ? t('auth.reset.done') : undefined} />
      <Alert text={error} />
      {done ? null : (
        <form
          className="lw-auth__form"
          onSubmit={(e) => {
            e.preventDefault();
            void m.run();
          }}
        >
          <Input label={t('auth.reset.password')} type="password" autoComplete="new-password" required value={value} onChange={(e) => m.setValue(e.currentTarget.value)} />
          <Button type="submit" loading={busy} disabled={value === ''}>
            {t('auth.reset.save')}
          </Button>
        </form>
      )}
    </div>
  );
}

/** The invited email (masked) and an accept button for the signed-in user. */
export function InviteAccept(props: InviteAcceptProps): ReactNode {
  const m = useMachine(props, (p) => new InviteAcceptMachine(p));
  const { busy, done, email, error } = m.state();
  const t = m.t;
  return (
    <div className="lw-auth">
      <Heading>{t('auth.invite.title')}</Heading>
      <Status text={done ? t('auth.invite.done') : undefined} />
      <Alert text={error} />
      {email !== undefined && !done ? (
        <>
          <p className="lw-auth__intro">{t('auth.invite.intro', { email: email ?? '' })}</p>
          <Button loading={busy} onClick={() => void m.run()}>
            {t('auth.invite.accept')}
          </Button>
        </>
      ) : null}
    </div>
  );
}
