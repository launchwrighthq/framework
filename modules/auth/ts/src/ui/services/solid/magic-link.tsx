/** @jsxImportSource solid-js */
// The Solid view of the magic link confirm screen. `../machines/magic-link.mts` holds
// the state and the rules.
import { Button } from '@launchwrighthq/ui/solid';
import { createEffect, Show, type JSX } from 'solid-js';
import { MagicLinkMachine, type MagicLinkConfirmProps } from '../machines/magic-link.mts';
import { Alert, bindMachine, Heading, Status } from './parts.tsx';

export type { MagicLinkClient, MagicLinkConfirmProps } from '../machines/magic-link.mts';

export function MagicLinkConfirm(props: MagicLinkConfirmProps): JSX.Element {
  const m = new MagicLinkMachine(() => props);
  const s = bindMachine(m);
  const t = m.t;
  let heading: HTMLHeadingElement | undefined;

  createEffect(() => {
    if (s.closed) heading?.focus();
  });

  return (
    <div class="lw-auth" aria-busy={s.busy ? 'true' : undefined}>
      <Heading ref={(el) => (heading = el)}>{t('auth.link.title')}</Heading>
      <Show when={!s.closed && !s.done}>
        <p class="lw-auth__intro">{t('auth.link.intro')}</p>
      </Show>
      <Alert text={s.error} />
      <Status text={s.done ? t('auth.link.done') : undefined} />
      <Show
        when={!s.closed}
        fallback={
          <a class="lw-auth__link" href={props.signInUrl ?? '/'}>
            {t('auth.link.again')}
          </a>
        }
      >
        <Button loading={s.busy} disabled={s.done} onClick={() => void m.confirm()}>
          {t('auth.link.submit')}
        </Button>
      </Show>
    </div>
  );
}
