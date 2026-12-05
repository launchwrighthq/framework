/** @jsxImportSource react */
// The React views of the sign-in screens. The machines of `../machines/sign-in.mts`
// hold the state and the rules.
import { Button, Input } from '@launchwrighthq/ui/react';
import { type FormEvent, type ReactNode, useEffect, useId, useRef } from 'react';
import { CodeEntryMachine, type CodeEntryProps, SignInMachine, type SignInProps } from '../machines/sign-in.mts';
import { Alert, CodeInput, focusFirst, Heading, Status, useMachine } from './parts.tsx';

export type { CodeEntryClient, CodeEntryProps, SignInClient, SignInProps } from '../machines/sign-in.mts';

/**
 * Sign in: an email field that sends a magic link or a 6-digit code, per the options, and the other
 * methods that are on (password, Google, Telegram).
 */
export function SignIn(props: SignInProps): ReactNode {
  const m = useMachine(props, (p) => new SignInMachine(p));
  const s = m.state();
  const { busy, error, fieldError, left, password, step } = s;
  const t = m.t;
  const heading = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (step === 'sent' || step === 'failed') heading.current?.focus();
    else if (step === 'email' || step === 'password') root.current?.querySelector<HTMLInputElement>('input')?.focus();
  }, [step]);

  const submit = (action: 'send' | 'password') => (event: FormEvent) => {
    event.preventDefault();
    m.submit(action);
  };
  const email = s.email.trim();

  if (step === 'code') {
    return (
      <div className="lw-auth" ref={root}>
        <CodeEntry client={m.client} t={t} email={email} resendSeconds={m.resendSeconds} startedAt={left} onSignedIn={m.done} onBack={() => m.show('email')} />
      </div>
    );
  }

  return (
    <div className="lw-auth" ref={root} aria-busy={step === 'loading' || busy ? 'true' : undefined}>
      <Heading ref={heading}>{t('auth.signIn.title')}</Heading>
      {step === 'loading' ? <Status text={t('auth.common.loading')} /> : null}
      {step === 'failed' ? (
        <>
          <Alert text={error} />
          <Button onClick={() => void m.load()}>{t('auth.common.retry')}</Button>
        </>
      ) : null}
      {step === 'sent' ? (
        <>
          <Status text={t('auth.signIn.linkSent', { email })} />
          <Alert text={error} />
          <div className="lw-auth__actions">
            <Button variant="secondary" disabled={left > 0} loading={busy} onClick={() => void m.send()}>
              {left > 0 ? t('auth.common.resendIn', { seconds: left }) : t('auth.common.resend')}
            </Button>
            <Button variant="ghost" onClick={() => m.show('email')}>
              {t('auth.signIn.changeEmail')}
            </Button>
          </div>
        </>
      ) : null}
      {step === 'password' ? (
        <form className="lw-auth__form" onSubmit={submit('password')} noValidate>
          <Input label={t('auth.signIn.email')} type="email" autoComplete="email" required value={s.email} onChange={(e) => m.setEmail(e.currentTarget.value)} />
          <Input label={t('auth.signIn.password')} type="password" autoComplete="current-password" required value={password} onChange={(e) => m.setPassword(e.currentTarget.value)} />
          <Alert text={error} />
          <Button type="submit" loading={busy}>
            {t('auth.signIn.passwordSubmit')}
          </Button>
          <Button variant="ghost" onClick={() => m.show('email')}>
            {t('auth.common.cancel')}
          </Button>
        </form>
      ) : null}
      {step === 'email' ? (
        <>
          {m.mode === 'none' ? (
            <p className="lw-auth__intro">{t('auth.signIn.noMethod')}</p>
          ) : (
            <>
              <p className="lw-auth__intro">{m.mode === 'link' ? t('auth.signIn.introLink') : t('auth.signIn.introCode')}</p>
              <form className="lw-auth__form" onSubmit={submit('send')} noValidate>
                <Input
                  label={t('auth.signIn.email')}
                  type="email"
                  name="email"
                  autoComplete="email"
                  required
                  value={s.email}
                  error={fieldError}
                  onChange={(e) => m.setEmail(e.currentTarget.value)}
                />
                <Alert text={error} />
                <Button type="submit" loading={busy}>
                  {m.mode === 'link' ? t('auth.signIn.sendLink') : t('auth.signIn.sendCode')}
                </Button>
              </form>
            </>
          )}
          {m.others.length > 0 ? (
            <div className="lw-auth__methods">
              <p className="lw-auth__divider">{t('auth.signIn.other')}</p>
              {m.others.map((method) =>
                method === 'password' ? (
                  <Button key={method} variant="secondary" onClick={() => m.show('password')}>
                    {t('auth.signIn.withPassword')}
                  </Button>
                ) : (
                  <a key={method} className="lw-auth__link" href={m.client.oidcStartUrl(method)}>
                    {method === 'google' ? t('auth.signIn.google') : t('auth.signIn.telegram')}
                  </a>
                ),
              )}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * Code entry: six inputs with paste support, resend with a countdown, and the error, expired and
 * locked states. A full code is sent at once.
 */
export function CodeEntry(props: CodeEntryProps): ReactNode {
  const m = useMachine(props, (p) => new CodeEntryMachine(p));
  const { busy, closed, digits, error, focusTick, left, status } = m.state();
  const t = m.t;
  const errorId = useId();
  const fields = useRef<HTMLFieldSetElement>(null);

  useEffect(() => focusFirst(fields.current), [focusTick]);

  return (
    <div className="lw-auth__form" aria-busy={busy ? 'true' : undefined}>
      <Heading>{t('auth.code.title')}</Heading>
      <p className="lw-auth__intro">{t('auth.code.intro', { email: props.email })}</p>
      <form
        className="lw-auth__form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void m.verify(digits.join(''));
        }}
      >
        <CodeInput
          ref={fields}
          digits={digits}
          onDigits={(d) => m.setDigits(d)}
          onComplete={(code) => void m.verify(code)}
          legend={t('auth.code.group')}
          t={t}
          invalid={error !== undefined}
          disabled={closed}
          describedBy={errorId}
        />
        <Alert id={errorId} text={error} />
        <Status text={status} />
        {closed ? (
          <Button onClick={() => void m.resend()} loading={busy}>
            {t('auth.code.newCode')}
          </Button>
        ) : (
          <>
            <Button type="submit" loading={busy} disabled={digits.some((d) => d === '')}>
              {t('auth.code.submit')}
            </Button>
            <Button variant="secondary" disabled={left > 0 || busy} onClick={() => void m.resend()}>
              {left > 0 ? t('auth.common.resendIn', { seconds: left }) : t('auth.common.resend')}
            </Button>
          </>
        )}
        {props.onBack !== undefined ? (
          <Button variant="ghost" onClick={props.onBack}>
            {t('auth.code.back')}
          </Button>
        ) : null}
      </form>
    </div>
  );
}
