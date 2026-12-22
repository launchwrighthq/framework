// The console sign-in route: email (or a user name when `auth` takes one) and password, then the
// TOTP step when `auth` asks for it.
// `auth` sets the session cookie, and `ConsoleApp` reads `me` again after `onSignedIn`.
import { Alert, Button, Input } from '@launchwrighthq/ui/react';
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from 'react';
import type { ConsoleBrandOption } from './brand.tsx';
import type { Translate } from './i18n.mts';
import { ScreenFrame } from './screen.tsx';
import type { ConsoleSignInClient, TotpProof } from './sign-in-client.mts';
import { signInFailure, signInText } from './sign-in-route.mts';
import './css/screen.css';

export interface ConsoleSignInProps {
  client: ConsoleSignInClient;
  t: Translate;
  /** Runs after `auth` set the session cookie. */
  onSignedIn: () => void;
  brand?: ConsoleBrandOption;
}

type Step = 'password' | 'totp';

/** The first step: email and password. With `names`, the first field also takes a user name. */
function PasswordStep({ t, busy, names, submit }: { t: Translate; busy: boolean; names: boolean; submit: (email: string, password: string) => void }): ReactNode {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const send = (event: FormEvent): void => {
    event.preventDefault();
    submit(email.trim(), password);
  };
  return (
    <form className="lw-console-screen-form" onSubmit={send} data-testid="console-sign-in-password">
      <Input
        label={t(names ? 'console.signIn.emailOrName' : 'console.signIn.email')}
        type={names ? 'text' : 'email'}
        autoComplete="username"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Input label={t('console.signIn.password')} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      <Button type="submit" size="lg" loading={busy}>
        {t('console.signIn.submit')}
      </Button>
    </form>
  );
}

function TotpStep({ t, busy, submit, restart }: { t: Translate; busy: boolean; submit: (proof: TotpProof) => void; restart: () => void }): ReactNode {
  const [value, setValue] = useState('');
  const [recovery, setRecovery] = useState(false);
  const send = (event: FormEvent): void => {
    event.preventDefault();
    const text = value.trim();
    submit(recovery ? { recoveryCode: text } : { code: text.replace(/\s+/g, '') });
  };
  const flip = (): void => {
    setRecovery(!recovery);
    setValue('');
  };
  return (
    <form className="lw-console-screen-form" onSubmit={send} data-testid="console-sign-in-totp">
      <Input
        className="lw-console-screen-code"
        label={t(recovery ? 'console.signIn.recoveryCode' : 'console.signIn.code')}
        autoComplete="one-time-code"
        inputMode={recovery ? 'text' : 'numeric'}
        required
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <Button type="submit" size="lg" loading={busy}>
        {t('console.signIn.confirm')}
      </Button>
      <div className="lw-console-screen-links">
        <Button variant="ghost" size="sm" onClick={flip}>
          {t(recovery ? 'console.signIn.useCode' : 'console.signIn.useRecovery')}
        </Button>
        <Button variant="ghost" size="sm" onClick={restart}>
          {t('console.signIn.restart')}
        </Button>
      </div>
    </form>
  );
}

export function ConsoleSignIn({ client, t: translate, onSignedIn, brand }: ConsoleSignInProps): ReactNode {
  const t = useMemo(() => signInText(translate), [translate]);
  const [step, setStep] = useState<Step>('password');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [passwordOff, setPasswordOff] = useState(false);
  const [names, setNames] = useState(false);

  useEffect(() => {
    let live = true;
    const read = client.options ? client.options() : client.methods().then((methods) => ({ methods, names: false }));
    read.then(
      (options) => {
        if (!live) return;
        setPasswordOff(!options.methods.includes('password'));
        setNames(options.names);
      },
      (err: unknown) => {
        if (!live) return;
        const failure = signInFailure(err);
        setError(t(failure.key, failure.vars));
      },
    );
    return () => {
      live = false;
    };
  }, [client, t]);

  const attempt = (work: () => Promise<Step | 'done'>): void => {
    setBusy(true);
    setError(null);
    work().then(
      (next) => {
        setBusy(false);
        if (next === 'done') onSignedIn();
        else setStep(next);
      },
      (err: unknown) => {
        setBusy(false);
        const failure = signInFailure(err, { names });
        if (failure.restart) setStep('password');
        setError(t(failure.key, failure.vars));
      },
    );
  };
  const password = (email: string, secret: string): void =>
    attempt(async () => ((await client.password(email, secret)) === 'totp' ? 'totp' : 'done'));
  const totp = (proof: TotpProof): void =>
    attempt(async () => {
      await client.totp(proof);
      return 'done';
    });
  const restart = (): void => {
    setError(null);
    setStep('password');
  };

  return (
    <ScreenFrame brand={brand} testId="console-sign-in">
      <section className="lw-console-screen-card" aria-labelledby="lw-console-sign-in-title">
        <header className="lw-console-screen-head">
          <h1 id="lw-console-sign-in-title" className="lw-console-screen-title">
            {t(step === 'password' ? 'console.signIn.title' : 'console.signIn.totpHeading')}
          </h1>
          <p className="lw-console-screen-text">{t(step === 'password' ? 'console.signIn.lead' : 'console.signIn.totpTitle')}</p>
        </header>
        {passwordOff ? <Alert tone="warning">{t('console.signIn.methodOff')}</Alert> : null}
        {error !== null ? <Alert tone="error">{error}</Alert> : null}
        {step === 'password' ? <PasswordStep t={t} busy={busy} names={names} submit={password} /> : <TotpStep t={t} busy={busy} submit={totp} restart={restart} />}
      </section>
    </ScreenFrame>
  );
}
