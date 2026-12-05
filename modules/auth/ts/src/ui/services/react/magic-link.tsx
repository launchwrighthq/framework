/** @jsxImportSource react */
// The React view of the magic link confirm screen. `../machines/magic-link.mts` holds
// the state and the rules.
import { Button } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useRef } from 'react';
import { MagicLinkMachine, type MagicLinkConfirmProps } from '../machines/magic-link.mts';
import { Alert, Heading, Status, useMachine } from './parts.tsx';

export type { MagicLinkClient, MagicLinkConfirmProps } from '../machines/magic-link.mts';

export function MagicLinkConfirm(props: MagicLinkConfirmProps): ReactNode {
  const m = useMachine(props, (p) => new MagicLinkMachine(p));
  const { busy, closed, done, error } = m.state();
  const t = m.t;
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (closed) heading.current?.focus();
  }, [closed]);

  return (
    <div className="lw-auth" aria-busy={busy ? 'true' : undefined}>
      <Heading ref={heading}>{t('auth.link.title')}</Heading>
      {!closed && !done ? <p className="lw-auth__intro">{t('auth.link.intro')}</p> : null}
      <Alert text={error} />
      <Status text={done ? t('auth.link.done') : undefined} />
      {closed ? (
        <a className="lw-auth__link" href={props.signInUrl ?? '/'}>
          {t('auth.link.again')}
        </a>
      ) : (
        <Button loading={busy} disabled={done} onClick={() => void m.confirm()}>
          {t('auth.link.submit')}
        </Button>
      )}
    </div>
  );
}
