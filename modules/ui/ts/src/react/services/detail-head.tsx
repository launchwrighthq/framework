/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { Avatar } from './avatar.tsx';
import { cx, useKitClass } from './context.tsx';
import { CopyButton } from './copy-button.tsx';
import '../../services/kit-css/detail-head.css';

/** One named fact of a `DetailHead`. */
export interface DetailFact {
  label: string;
  value: ReactNode;
  /** The text that a copy button after the value copies. */
  copy?: string | undefined;
  /** The name of the copy button. Default `Copy <label>`. */
  copyLabel?: string | undefined;
}

export interface DetailHeadProps {
  title: string;
  /** The picture of the record. Without it the avatar shows the initials of the title. */
  src?: string | undefined;
  /** Badges under the title. */
  beside?: ReactNode;
  /** A control at the end of the head, such as a menu. */
  action?: ReactNode;
  facts?: readonly DetailFact[] | undefined;
  className?: string | undefined;
}

/** The head of one record: an avatar, the name with its badges, an action, then short facts. */
export function DetailHead({ title, src, beside, action, facts, className }: DetailHeadProps): ReactNode {
  const k = useKitClass('detail-head');
  return (
    <div className={cx(k('root'), className)}>
      <Avatar name={title} size="lg" {...(src === undefined ? {} : { src })} />
      <div className={k('titles')}>
        <h2 className={k('title')}>{title}</h2>
        {beside ? <div className={k('beside')}>{beside}</div> : null}
      </div>
      {action ? <div className={k('action')}>{action}</div> : null}
      {facts ? (
        <dl className={k('facts')}>
          {facts.map((fact) => (
            <div key={fact.label} className={k('fact')}>
              <dt>{fact.label}</dt>
              <dd>
                <span className={k('value', fact.copy !== undefined && 'copy')}>{fact.value}</span>
                {fact.copy === undefined ? null : <CopyButton text={fact.copy} label={fact.copyLabel ?? `Copy ${fact.label}`} />}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
