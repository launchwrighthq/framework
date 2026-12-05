/** @jsxImportSource solid-js */
// The Solid views of the TOTP screens. The machines of `../machines/totp.mts` hold the
// state and the rules.
import { Button, Checkbox, Input } from '@launchwrighthq/ui/solid';
import { createEffect, createUniqueId, For, Match, on, Show, Switch, type JSX } from 'solid-js';
import { challengeReady, TotpChallengeMachine, type TotpChallengeProps, TotpSetupMachine, type TotpSetupProps } from '../machines/totp.mts';
import { secretGroups } from '../screens.mts';
import { Alert, bindMachine, CodeInput, CodesPanel, focusFirst, Heading, QrCode, Status } from './parts.tsx';

export type { TotpChallengeClient, TotpChallengeProps, TotpSetupClient, TotpSetupProps } from '../machines/totp.mts';

/** TOTP setup: the QR code and the secret, a code to confirm, then the recovery codes, shown once. */
export function TotpSetup(props: TotpSetupProps): JSX.Element {
  const m = new TotpSetupMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  const errorId = createUniqueId();
  let heading: HTMLHeadingElement | undefined;
  let fields: HTMLFieldSetElement | undefined;

  createEffect(on(() => s.step, (step) => (step === 'scan' ? undefined : heading?.focus()), { defer: true }));
  createEffect(on(() => s.focusTick, () => focusFirst(fields), { defer: true }));

  return (
    <div class="lw-auth" aria-busy={s.step === 'loading' || s.busy ? 'true' : undefined}>
      <Heading ref={(el) => (heading = el)}>{s.step === 'codes' ? t('auth.recovery.title') : t('auth.totpSetup.title')}</Heading>
      <Switch>
        <Match when={s.step === 'loading'}>
          <Status text={t('auth.common.loading')} />
        </Match>
        <Match when={s.step === 'failed'}>
          <Alert text={s.error} />
          <Button onClick={() => void m.enroll()}>{t('auth.common.retry')}</Button>
        </Match>
        <Match when={s.step === 'enabled'}>
          <Status text={t('auth.totpSetup.enabled')} />
        </Match>
        <Match when={s.step === 'done'}>
          <Status text={t('auth.totpSetup.done')} />
        </Match>
        <Match when={s.step === 'codes'}>
          <CodesPanel codes={s.codes} t={t} onDone={() => m.saved()} />
        </Match>
        <Match when={s.step === 'scan' && s.enrollment}>
          {(e) => (
            <>
              <p class="lw-auth__intro">{t('auth.totpSetup.scan')}</p>
              <QrCode uri={e().uri} label={t('auth.totpSetup.qr')} />
              <p class="lw-auth__intro">{t('auth.totpSetup.manual')}</p>
              <code class="lw-auth__secret" aria-label={t('auth.totpSetup.key')} data-lw-volatile>
                <For each={secretGroups(e().secret)}>{(group) => <span>{group}</span>}</For>
              </code>
              <div class="lw-auth__actions">
                <Button variant="secondary" size="sm" onClick={() => void m.copySecret()}>
                  {t('auth.totpSetup.copyKey')}
                </Button>
                <Status text={s.copied ? t('auth.common.copied') : undefined} />
              </div>
              <form
                class="lw-auth__form"
                novalidate
                onSubmit={(ev) => {
                  ev.preventDefault();
                  void m.confirm(s.digits.join(''));
                }}
              >
                <CodeInput
                  ref={(el) => (fields = el)}
                  legend={t('auth.totpSetup.confirm')}
                  describedBy={errorId}
                  invalid={s.error !== undefined}
                  digits={s.digits}
                  onDigits={(d) => m.setDigits(d)}
                  onComplete={(code) => void m.confirm(code)}
                  t={t}
                />
                <Alert id={errorId} text={s.error} />
                <Button type="submit" loading={s.busy} disabled={s.digits.some((d) => d === '')}>
                  {t('auth.totpSetup.submit')}
                </Button>
              </form>
            </>
          )}
        </Match>
      </Switch>
    </div>
  );
}

/** The TOTP challenge after the first factor, with "trust this browser" and a recovery code instead. */
export function TotpChallenge(props: TotpChallengeProps): JSX.Element {
  const m = new TotpChallengeMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  const errorId = createUniqueId();
  let root: HTMLDivElement | undefined;

  // The server HTML focuses the first input through `autofocus`, so the mount focus changes nothing.
  createEffect(on(() => s.focusTick, () => focusFirst(root)));

  return (
    <div class="lw-auth" ref={root} aria-busy={s.busy ? 'true' : undefined}>
      <Heading>{t('auth.totpChallenge.title')}</Heading>
      <Show
        when={!s.expired}
        fallback={
          <>
            <Alert text={s.error} />
            <a class="lw-auth__link" href={props.signInUrl ?? '/'}>
              {t('auth.totpChallenge.signInAgain')}
            </a>
          </>
        }
      >
        <form
          class="lw-auth__form"
          novalidate
          onSubmit={(e) => {
            e.preventDefault();
            void m.submit();
          }}
        >
          <Show
            when={s.recovery}
            fallback={
              <>
                <p class="lw-auth__intro">{t('auth.totpChallenge.intro')}</p>
                <CodeInput
                  autofocus
                  legend={t('auth.code.group')}
                  describedBy={errorId}
                  invalid={s.error !== undefined}
                  digits={s.digits}
                  onDigits={(d) => m.setDigits(d)}
                  onComplete={(code) => void m.verify({ code })}
                  t={t}
                />
              </>
            }
          >
            <Input
              label={t('auth.totpChallenge.recovery')}
              autocomplete="off"
              autocapitalize="characters"
              spellcheck={false}
              value={s.recoveryCode}
              onInput={(e) => m.setRecoveryCode(e.currentTarget.value)}
            />
          </Show>
          <Alert id={errorId} text={s.error} />
          <Checkbox label={t('auth.totpChallenge.trust', { days: m.trustDays })} checked={s.trust} onChange={(e) => m.setTrust(e.currentTarget.checked)} />
          <Button type="submit" loading={s.busy} disabled={!challengeReady(s)}>
            {t('auth.totpChallenge.submit')}
          </Button>
          <Button variant="ghost" onClick={() => m.toggleRecovery()}>
            {s.recovery ? t('auth.totpChallenge.useCode') : t('auth.totpChallenge.useRecovery')}
          </Button>
        </form>
      </Show>
    </div>
  );
}
