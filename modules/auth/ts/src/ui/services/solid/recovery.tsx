/** @jsxImportSource solid-js */
// The Solid view of the recovery codes screen. `../machines/recovery.mts` holds the
// state and the rules.
import { Button, Dialog, Input } from '@launchwrighthq/ui/solid';
import { createEffect, on, Show, type JSX } from 'solid-js';
import { codeComplete, RecoveryCodesMachine, type RecoveryCodesProps } from '../machines/recovery.mts';
import { bindMachine, CodesPanel, DialogActions, Heading } from './parts.tsx';

export type { RecoveryCodesClient, RecoveryCodesProps } from '../machines/recovery.mts';

export function RecoveryCodes(props: RecoveryCodesProps): JSX.Element {
  const m = new RecoveryCodesMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  let heading: HTMLHeadingElement | undefined;

  createEffect(on(() => s.focusTick, () => heading?.focus(), { defer: true }));

  return (
    <div class="lw-auth" aria-busy={s.busy ? 'true' : undefined}>
      <Heading ref={(el) => (heading = el)}>{t('auth.recovery.title')}</Heading>
      <Show
        when={s.shown}
        fallback={
          <>
            <p class="lw-auth__intro">{t('auth.recovery.regenerateIntro')}</p>
            <Button variant="secondary" onClick={() => m.ask()}>
              {t('auth.recovery.regenerate')}
            </Button>
          </>
        }
      >
        {(codes) => <CodesPanel codes={codes()} t={t} onDone={() => m.saved()} />}
      </Show>
      <Dialog open={s.open} onClose={m.close} title={t('auth.recovery.confirmTitle')} description={t('auth.recovery.confirmIntro')}>
        <form
          class="lw-auth__form"
          novalidate
          onSubmit={(e) => {
            e.preventDefault();
            void m.regenerate();
          }}
        >
          <Input label={t('auth.recovery.code')} inputMode="numeric" autocomplete="one-time-code" value={s.code} error={s.error} onInput={(e) => m.setCode(e.currentTarget.value)} />
          <DialogActions label={t('auth.recovery.confirm')} cancel={t('auth.common.cancel')} submit danger loading={s.busy} disabled={!codeComplete(s.code)} onCancel={m.close} />
        </form>
      </Dialog>
    </div>
  );
}
