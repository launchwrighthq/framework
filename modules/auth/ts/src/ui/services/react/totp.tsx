/** @jsxImportSource react */
// The React views of the TOTP screens. The machines of `../machines/totp.mts` hold the
// state and the rules.
import { Button, Checkbox, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { challengeReady, TotpChallengeMachine, type TotpChallengeProps, TotpSetupMachine, type TotpSetupProps } from '../machines/totp.mts';
import { secretGroups } from '../screens.mts';
import { Alert, CodeInput, CodesPanel, focusFirst, Heading, QrCode, Status, useMachine } from './parts.tsx';

export type { TotpChallengeClient, TotpChallengeProps, TotpSetupClient, TotpSetupProps } from '../machines/totp.mts';

/** TOTP setup: the QR code and the secret, a code to confirm, then the recovery codes, shown once. */
export function TotpSetup(props: TotpSetupProps): ReactNode {
  const m = useMachine(props, (p) => new TotpSetupMachine(p));
  const s = m.state();
  const { busy, codes, copied, digits, error, focusTick, step } = s;
  const t = m.t;
  const errorId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const fields = useRef<HTMLFieldSetElement>(null);
  const mounted = useRef(false);

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    if (step !== 'scan') heading.current?.focus();
  }, [step]);
  useEffect(() => {
    if (focusTick > 0) focusFirst(fields.current);
  }, [focusTick]);

  const enrollment = s.enrollment;
  return (
    <div className="lw-auth" aria-busy={step === 'loading' || busy ? 'true' : undefined}>
      <Heading ref={heading}>{step === 'codes' ? t('auth.recovery.title') : t('auth.totpSetup.title')}</Heading>
      {step === 'loading' ? <Status text={t('auth.common.loading')} /> : null}
      {step === 'failed' ? (
        <>
          <Alert text={error} />
          <Button onClick={() => void m.enroll()}>{t('auth.common.retry')}</Button>
        </>
      ) : null}
      {step === 'enabled' ? <Status text={t('auth.totpSetup.enabled')} /> : null}
      {step === 'done' ? <Status text={t('auth.totpSetup.done')} /> : null}
      {step === 'codes' ? <CodesPanel codes={codes} t={t} onDone={() => m.saved()} /> : null}
      {step === 'scan' && enrollment !== undefined ? (
        <>
          <p className="lw-auth__intro">{t('auth.totpSetup.scan')}</p>
          <QrCode uri={enrollment.uri} label={t('auth.totpSetup.qr')} />
          <p className="lw-auth__intro">{t('auth.totpSetup.manual')}</p>
          <code className="lw-auth__secret" aria-label={t('auth.totpSetup.key')} data-lw-volatile="">
            {secretGroups(enrollment.secret).map((group, i) => (
              // A secret can repeat a group, so the position is the key.
              <span key={i}>{group}</span>
            ))}
          </code>
          <div className="lw-auth__actions">
            <Button variant="secondary" size="sm" onClick={() => void m.copySecret()}>
              {t('auth.totpSetup.copyKey')}
            </Button>
            <Status text={copied ? t('auth.common.copied') : undefined} />
          </div>
          <form
            className="lw-auth__form"
            noValidate
            onSubmit={(ev) => {
              ev.preventDefault();
              void m.confirm(digits.join(''));
            }}
          >
            <CodeInput
              ref={fields}
              digits={digits}
              onDigits={(d) => m.setDigits(d)}
              onComplete={(code) => void m.confirm(code)}
              legend={t('auth.totpSetup.confirm')}
              t={t}
              invalid={error !== undefined}
              describedBy={errorId}
            />
            <Alert id={errorId} text={error} />
            <Button type="submit" loading={busy} disabled={digits.some((d) => d === '')}>
              {t('auth.totpSetup.submit')}
            </Button>
          </form>
        </>
      ) : null}
    </div>
  );
}

/** The TOTP challenge after the first factor, with "trust this browser" and a recovery code instead. */
export function TotpChallenge(props: TotpChallengeProps): ReactNode {
  const m = useMachine(props, (p) => new TotpChallengeMachine(p));
  const s = m.state();
  const { busy, digits, error, expired, focusTick, recovery, recoveryCode, trust } = s;
  const t = m.t;
  const errorId = useId();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => focusFirst(root.current), [focusTick]);

  return (
    <div className="lw-auth" ref={root} aria-busy={busy ? 'true' : undefined}>
      <Heading>{t('auth.totpChallenge.title')}</Heading>
      {expired ? (
        <>
          <Alert text={error} />
          <a className="lw-auth__link" href={props.signInUrl ?? '/'}>
            {t('auth.totpChallenge.signInAgain')}
          </a>
        </>
      ) : (
        <form
          className="lw-auth__form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void m.submit();
          }}
        >
          {recovery ? (
            <Input
              label={t('auth.totpChallenge.recovery')}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              value={recoveryCode}
              onChange={(e) => m.setRecoveryCode(e.currentTarget.value)}
            />
          ) : (
            <>
              <p className="lw-auth__intro">{t('auth.totpChallenge.intro')}</p>
              <CodeInput
                digits={digits}
                onDigits={(d) => m.setDigits(d)}
                onComplete={(code) => void m.verify({ code })}
                legend={t('auth.code.group')}
                t={t}
                invalid={error !== undefined}
                describedBy={errorId}
              />
            </>
          )}
          <Alert id={errorId} text={error} />
          <Checkbox label={t('auth.totpChallenge.trust', { days: m.trustDays })} checked={trust} onChange={(e) => m.setTrust(e.currentTarget.checked)} />
          <Button type="submit" loading={busy} disabled={!challengeReady(s)}>
            {t('auth.totpChallenge.submit')}
          </Button>
          <Button variant="ghost" onClick={() => m.toggleRecovery()}>
            {recovery ? t('auth.totpChallenge.useCode') : t('auth.totpChallenge.useRecovery')}
          </Button>
        </form>
      )}
    </div>
  );
}
