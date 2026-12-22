/** @jsxImportSource solid-js */
import CircleExclamationPoint from 'lucide-solid/icons/circle-exclamation-point';
import CircleCheck from 'lucide-solid/icons/circle-check';
import Info from 'lucide-solid/icons/info';
import OctagonExclamationPoint from 'lucide-solid/icons/octagon-exclamation-point';
import TriangleExclamationPoint from 'lucide-solid/icons/triangle-exclamation-point';
import { Show, type JSX } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import type { StatusTone } from '../../services/kit-rules.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/alert.css';

/** `critical` is a solid banner on one line, for an outage that stops work. */
export type AlertTone = StatusTone | 'critical';

export interface AlertProps {
  tone?: AlertTone;
  /** Replaces the icon of the tone. Null draws none. */
  icon?: JSX.Element | null;
  title?: JSX.Element;
  children?: JSX.Element;
  /** A control on the right, for example "Retry". */
  action?: JSX.Element;
  class?: string;
}

const ALERT_ICONS = { neutral: Info, info: Info, success: CircleCheck, warning: TriangleExclamationPoint, error: CircleExclamationPoint, critical: OctagonExclamationPoint } as const;
const ASSERTIVE: ReadonlySet<AlertTone> = new Set(['error', 'warning', 'critical']);

/**
 * A banner in the page flow. An `error`, `warning` or `critical` banner is an `alert`, another one
 * a polite `status`. The solid `critical` tone is for an outage that stops work.
 */
export function Alert(props: AlertProps): JSX.Element {
  const k = useKitClass('alert');
  const tone = () => props.tone ?? 'info';
  const text = (): JSX.Element => (
    <>
      <Show when={props.title}>
        <p class={k('title')}>{props.title}</p>
      </Show>
      <Show when={props.children}>
        <div class={k('body')}>{props.children}</div>
      </Show>
    </>
  );
  return (
    <div class={cx(k('root', tone()), props.class)} role={ASSERTIVE.has(tone()) ? 'alert' : 'status'}>
      <Show when={props.icon === undefined}>
        <Dynamic component={ALERT_ICONS[tone()]} class={k('icon')} aria-hidden="true" />
      </Show>
      <Show when={props.icon}>
        <span class={k('icon')} aria-hidden="true">
          {props.icon}
        </span>
      </Show>
      <Show when={tone() === 'critical'} fallback={text()}>
        <div class={k('text')}>{text()}</div>
      </Show>
      <Show when={props.action}>
        <div class={k('action')}>{props.action}</div>
      </Show>
    </div>
  );
}
