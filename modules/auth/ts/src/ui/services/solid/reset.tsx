/** @jsxImportSource solid-js */
// The Solid views: ask for a password reset link, set a new password from the
// link, and accept an invite. The machines of `../machines/reset.mts` hold the state and the rules.
import { Button, Input } from '@launchwrighthq/ui/solid';
import { Show, type JSX } from 'solid-js';
import {
  InviteAcceptMachine,
  type InviteAcceptProps,
  PasswordResetConfirmMachine,
  type PasswordResetConfirmProps,
  PasswordResetMachine,
  type PasswordResetProps,
} from '../machines/reset.mts';
import { Alert, bindMachine, Heading, Status } from './parts.tsx';

export type {
  InviteAcceptClient,
  InviteAcceptProps,
  PasswordResetClient,
  PasswordResetConfirmClient,
  PasswordResetConfirmProps,
  PasswordResetProps,
} from '../machines/reset.mts';

/** An email field that asks for a reset link. The answer never tells whether the account exists. */
export function PasswordReset(props: PasswordResetProps): JSX.Element {
  const m = new PasswordResetMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  return (
    <div class="lw-auth">
      <Heading>{t('auth.reset.title')}</Heading>
      <Status text={s.done ? t('auth.reset.sent') : undefined} />
      <Show when={!s.done}>
        <p class="lw-auth__intro">{t('auth.reset.intro')}</p>
        <form
          class="lw-auth__form"
          novalidate
          onSubmit={(e) => {
            e.preventDefault();
            void m.run();
          }}
        >
          <Input label={t('auth.reset.email')} type="email" autocomplete="email" required value={s.value} error={s.error} onInput={(e) => m.setValue(e.currentTarget.value)} />
          <Button type="submit" loading={s.busy}>
            {t('auth.reset.send')}
          </Button>
        </form>
      </Show>
    </div>
  );
}

/** A new password from a reset link. Every session of the account ends. */
export function PasswordResetConfirm(props: PasswordResetConfirmProps): JSX.Element {
  const m = new PasswordResetConfirmMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  return (
    <div class="lw-auth">
      <Heading>{t('auth.reset.newTitle')}</Heading>
      <Status text={s.done ? t('auth.reset.done') : undefined} />
      <Alert text={s.error} />
      <Show when={!s.done}>
        <form
          class="lw-auth__form"
          onSubmit={(e) => {
            e.preventDefault();
            void m.run();
          }}
        >
          <Input label={t('auth.reset.password')} type="password" autocomplete="new-password" required value={s.value} onInput={(e) => m.setValue(e.currentTarget.value)} />
          <Button type="submit" loading={s.busy} disabled={s.value === ''}>
            {t('auth.reset.save')}
          </Button>
        </form>
      </Show>
    </div>
  );
}

/** The invited email (masked) and an accept button for the signed-in user. */
export function InviteAccept(props: InviteAcceptProps): JSX.Element {
  const m = new InviteAcceptMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  return (
    <div class="lw-auth">
      <Heading>{t('auth.invite.title')}</Heading>
      <Status text={s.done ? t('auth.invite.done') : undefined} />
      <Alert text={s.error} />
      <Show when={s.email !== undefined && !s.done}>
        <p class="lw-auth__intro">{t('auth.invite.intro', { email: s.email ?? '' })}</p>
        <Button loading={s.busy} onClick={() => void m.run()}>
          {t('auth.invite.accept')}
        </Button>
      </Show>
    </div>
  );
}
