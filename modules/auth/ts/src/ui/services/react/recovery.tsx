/** @jsxImportSource react */
// The React view of the recovery codes screen. `../machines/recovery.mts` holds the
// state and the rules.
import { Button, Dialog, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useRef } from 'react';
import { codeComplete, RecoveryCodesMachine, type RecoveryCodesProps } from '../machines/recovery.mts';
import { CodesPanel, DialogActions, Heading, useMachine } from './parts.tsx';

export type { RecoveryCodesClient, RecoveryCodesProps } from '../machines/recovery.mts';

export function RecoveryCodes(props: RecoveryCodesProps): ReactNode {
  const m = useMachine(props, (p) => new RecoveryCodesMachine(p));
  const { busy, code, error, focusTick, open, shown } = m.state();
  const t = m.t;
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (focusTick > 0) heading.current?.focus();
  }, [focusTick]);

  return (
    <div className="lw-auth" aria-busy={busy ? 'true' : undefined}>
      <Heading ref={heading}>{t('auth.recovery.title')}</Heading>
      {shown !== undefined ? (
        <CodesPanel codes={shown} t={t} onDone={() => m.saved()} />
      ) : (
        <>
          <p className="lw-auth__intro">{t('auth.recovery.regenerateIntro')}</p>
          <Button variant="secondary" onClick={() => m.ask()}>
            {t('auth.recovery.regenerate')}
          </Button>
        </>
      )}
      <Dialog open={open} onClose={m.close} title={t('auth.recovery.confirmTitle')} description={t('auth.recovery.confirmIntro')}>
        <form
          className="lw-auth__form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void m.regenerate();
          }}
        >
          <Input
            label={t('auth.recovery.code')}
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            error={error}
            onChange={(e) => m.setCode(e.currentTarget.value)}
          />
          <DialogActions label={t('auth.recovery.confirm')} cancel={t('auth.common.cancel')} submit danger loading={busy} disabled={!codeComplete(code)} onCancel={m.close} />
        </form>
      </Dialog>
    </div>
  );
}
