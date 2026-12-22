/** @jsxImportSource react */
import type { ReactNode } from 'react';
import CircleExclamationPoint from 'lucide-react/icons/circle-exclamation-point';
import CircleCheck from 'lucide-react/icons/circle-check';
import Info from 'lucide-react/icons/info';
import OctagonExclamationPoint from 'lucide-react/icons/octagon-exclamation-point';
import TriangleExclamationPoint from 'lucide-react/icons/triangle-exclamation-point';
import type { StatusTone } from '../../services/kit-rules.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/alert.css';

/** `critical` is a solid banner on one line, for an outage that stops work. */
export type AlertTone = StatusTone | 'critical';

export interface AlertProps {
  tone?: AlertTone;
  /** Replaces the icon of the tone. Null draws none. */
  icon?: ReactNode | null;
  title?: ReactNode;
  children?: ReactNode;
  /** A control on the right, for example "Retry". */
  action?: ReactNode;
  className?: string;
}

const ALERT_ICONS = { neutral: Info, info: Info, success: CircleCheck, warning: TriangleExclamationPoint, error: CircleExclamationPoint, critical: OctagonExclamationPoint } as const;
const ASSERTIVE: ReadonlySet<AlertTone> = new Set(['error', 'warning', 'critical']);

/**
 * A banner in the page flow. An `error`, `warning` or `critical` banner is an `alert`, another one
 * a polite `status`. The solid `critical` tone is for an outage that stops work.
 */
export function Alert({ tone, icon, title, children, action, className }: AlertProps): ReactNode {
  const k = useKitClass('alert');
  const t = tone ?? 'info';
  const ToneIcon = ALERT_ICONS[t];
  const text = (
    <>
      {title ? <p className={k('title')}>{title}</p> : null}
      {children ? <div className={k('body')}>{children}</div> : null}
    </>
  );
  return (
    <div className={cx(k('root', t), className)} role={ASSERTIVE.has(t) ? 'alert' : 'status'}>
      {icon === undefined ? <ToneIcon className={k('icon')} aria-hidden="true" /> : null}
      {icon ? (
        <span className={k('icon')} aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {t === 'critical' ? <div className={k('text')}>{text}</div> : text}
      {action ? <div className={k('action')}>{action}</div> : null}
    </div>
  );
}
