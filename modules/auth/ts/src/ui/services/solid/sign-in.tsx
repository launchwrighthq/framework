/** @jsxImportSource solid-js */
// The Solid views of the sign-in screens. The machines of `../machines/sign-in.mts`
// hold the state and the rules.
import { Button, Input } from '@launchwrighthq/ui/solid';
import { createEffect, createUniqueId, For, Match, on, Show, Switch, type JSX } from 'solid-js';
import { CodeEntryMachine, type CodeEntryProps, modeOf, othersOf, SignInMachine, type SignInProps } from '../machines/sign-in.mts';
import { Alert, bindMachine, CodeInput, focusFirst, Heading, Status } from './parts.tsx';

export type { CodeEntryClient, CodeEntryProps, SignInClient, SignInProps } from '../machines/sign-in.mts';

/**
 * Sign in: an email field that sends a magic link or a 6-digit code, per the options, and the other
 * methods that are on (password, Google, Telegram).
 */
export function SignIn(props: SignInProps): JSX.Element {
  const m = new SignInMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  const email = () => s.email.trim();
  const mode = () => modeOf(props.mode, s.options);
  const others = () => othersOf(s.options);
  let heading: HTMLHeadingElement | undefined;
  let root: HTMLDivElement | undefined;

  createEffect(
    on(
      () => s.step,
      (step) => {
        if (step === 'sent' || step === 'failed') heading?.focus();
        else if (step === 'email' || step === 'password') root?.querySelector<HTMLInputElement>('input')?.focus();
      },
      { defer: true },
    ),
  );

  const submit = (action: 'send' | 'password') => (event: SubmitEvent) => {
    event.preventDefault();
    m.submit(action);
  };

  return (
    <div class="lw-auth" ref={root} aria-busy={s.step === 'loading' || s.busy ? 'true' : undefined}>
      <Switch>
        <Match when={s.step === 'code'}>
          <CodeEntry client={m.client} t={t} email={email()} resendSeconds={m.resendSeconds} startedAt={s.left} onSignedIn={m.done} onBack={() => m.show('email')} />
        </Match>
        <Match when={true}>
          <Heading ref={(el) => (heading = el)}>{t('auth.signIn.title')}</Heading>
          <Switch>
            <Match when={s.step === 'loading'}>
              <Status text={t('auth.common.loading')} />
            </Match>
            <Match when={s.step === 'failed'}>
              <Alert text={s.error} />
              <Button onClick={() => void m.load()}>{t('auth.common.retry')}</Button>
            </Match>
            <Match when={s.step === 'sent'}>
              <Status text={t('auth.signIn.linkSent', { email: email() })} />
              <Alert text={s.error} />
              <div class="lw-auth__actions">
                <Button variant="secondary" disabled={s.left > 0} loading={s.busy} onClick={() => void m.send()}>
                  {s.left > 0 ? t('auth.common.resendIn', { seconds: s.left }) : t('auth.common.resend')}
                </Button>
                <Button variant="ghost" onClick={() => m.show('email')}>
                  {t('auth.signIn.changeEmail')}
                </Button>
              </div>
            </Match>
            <Match when={s.step === 'password'}>
              <form class="lw-auth__form" onSubmit={submit('password')} novalidate>
                <Input label={t('auth.signIn.email')} type="email" autocomplete="email" required value={s.email} onInput={(e) => m.setEmail(e.currentTarget.value)} />
                <Input label={t('auth.signIn.password')} type="password" autocomplete="current-password" required value={s.password} onInput={(e) => m.setPassword(e.currentTarget.value)} />
                <Alert text={s.error} />
                <Button type="submit" loading={s.busy}>
                  {t('auth.signIn.passwordSubmit')}
                </Button>
                <Button variant="ghost" onClick={() => m.show('email')}>
                  {t('auth.common.cancel')}
                </Button>
              </form>
            </Match>
            <Match when={s.step === 'email'}>
              <Show when={mode() !== 'none'} fallback={<p class="lw-auth__intro">{t('auth.signIn.noMethod')}</p>}>
                <p class="lw-auth__intro">{mode() === 'link' ? t('auth.signIn.introLink') : t('auth.signIn.introCode')}</p>
                <form class="lw-auth__form" onSubmit={submit('send')} novalidate>
                  <Input
                    label={t('auth.signIn.email')}
                    type="email"
                    name="email"
                    autocomplete="email"
                    required
                    value={s.email}
                    error={s.fieldError}
                    onInput={(e) => m.setEmail(e.currentTarget.value)}
                  />
                  <Alert text={s.error} />
                  <Button type="submit" loading={s.busy}>
                    {mode() === 'link' ? t('auth.signIn.sendLink') : t('auth.signIn.sendCode')}
                  </Button>
                </form>
              </Show>
              <Show when={others().length > 0}>
                <div class="lw-auth__methods">
                  <p class="lw-auth__divider">{t('auth.signIn.other')}</p>
                  <For each={others()}>
                    {(method) => (
                      <Show
                        when={method !== 'password'}
                        fallback={
                          <Button variant="secondary" onClick={() => m.show('password')}>
                            {t('auth.signIn.withPassword')}
                          </Button>
                        }
                      >
                        <a class="lw-auth__link" href={m.client.oidcStartUrl(method)}>
                          {method === 'google' ? t('auth.signIn.google') : t('auth.signIn.telegram')}
                        </a>
                      </Show>
                    )}
                  </For>
                </div>
              </Show>
            </Match>
          </Switch>
        </Match>
      </Switch>
    </div>
  );
}

/**
 * Code entry: six inputs with paste support, resend with a countdown, and the error, expired and
 * locked states. A full code is sent at once.
 */
export function CodeEntry(props: CodeEntryProps): JSX.Element {
  const m = new CodeEntryMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  const errorId = createUniqueId();
  let fields: HTMLFieldSetElement | undefined;

  createEffect(on(() => s.focusTick, () => focusFirst(fields)));

  return (
    <div class="lw-auth__form" aria-busy={s.busy ? 'true' : undefined}>
      <Heading>{t('auth.code.title')}</Heading>
      <p class="lw-auth__intro">{t('auth.code.intro', { email: props.email })}</p>
      <form
        class="lw-auth__form"
        novalidate
        onSubmit={(e) => {
          e.preventDefault();
          void m.verify(s.digits.join(''));
        }}
      >
        <CodeInput
          ref={(el) => (fields = el)}
          legend={t('auth.code.group')}
          describedBy={errorId}
          invalid={s.error !== undefined}
          disabled={s.closed}
          digits={s.digits}
          onDigits={(d) => m.setDigits(d)}
          onComplete={(code) => void m.verify(code)}
          t={t}
        />
        <Alert id={errorId} text={s.error} />
        <Status text={s.status} />
        <Show
          when={!s.closed}
          fallback={
            <Button onClick={() => void m.resend()} loading={s.busy}>
              {t('auth.code.newCode')}
            </Button>
          }
        >
          <Button type="submit" loading={s.busy} disabled={s.digits.some((d) => d === '')}>
            {t('auth.code.submit')}
          </Button>
          <Button variant="secondary" disabled={s.left > 0 || s.busy} onClick={() => void m.resend()}>
            {s.left > 0 ? t('auth.common.resendIn', { seconds: s.left }) : t('auth.common.resend')}
          </Button>
        </Show>
        <Show when={props.onBack}>
          <Button variant="ghost" onClick={() => props.onBack?.()}>
            {t('auth.code.back')}
          </Button>
        </Show>
      </form>
    </div>
  );
}
