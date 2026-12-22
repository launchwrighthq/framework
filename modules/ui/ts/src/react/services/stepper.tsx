/** @jsxImportSource react */
import type { ReactNode } from 'react';
import Check from 'lucide-react/icons/check';
import Circle from 'lucide-react/icons/circle';
import CircleCheck from 'lucide-react/icons/circle-check';
import CircleDot from 'lucide-react/icons/circle-dot';
import CircleX from 'lucide-react/icons/circle-x';
import X from 'lucide-react/icons/x';
import { type StepState, stepState } from '../../services/step-state.mts';
import { cx, useKitClass } from './context.tsx';
import { Spinner } from './spinner.tsx';
import '../../services/kit-css/stepper.css';

export interface StepperProps {
  steps: readonly ReactNode[];
  /** The index of the current step, from 0. */
  current: number;
  label: string;
  /** The indexes of the done steps. Default: every step before the current one. */
  done?: readonly number[] | undefined;
  /** Makes each done step a button that opens it again. */
  onPick?: ((index: number) => void) | undefined;
  /** The current step is at work: it shows a spinner. */
  running?: boolean | undefined;
  /** The failed steps by index, each with its message. */
  failed?: Readonly<Record<number, ReactNode>> | undefined;
  /** Default `md`. */
  size?: 'sm' | 'md' | undefined;
  /** One step per line with a state icon, for the progress of a job. */
  vertical?: boolean | undefined;
  className?: string;
}

const ICONS = { done: CircleCheck, current: CircleDot, failed: CircleX, waiting: Circle } as const;

/** The mark of one step: a state icon in a column, else a number that turns into a tick or a cross. */
function StepMark({ state, index, vertical }: { state: StepState; index: number; vertical: boolean }): ReactNode {
  if (state === 'running') return <Spinner size="sm" />;
  if (vertical) {
    const Icon = ICONS[state];
    return <Icon />;
  }
  if (state === 'done') return <Check />;
  return state === 'failed' ? <X /> : index + 1;
}

/** The steps of a flow. Done steps are marked, and the current step is `aria-current="step"`. */
export function Stepper({ steps, current, label, done, onPick, running, failed, size, vertical, className }: StepperProps): ReactNode {
  const k = useKitClass('stepper');
  return (
    <ol aria-label={label} className={cx(k('root', size === 'sm' && 'sm', vertical && 'vertical'), className)}>
      {steps.map((step, i) => {
        const state = stepState(i, { current, done, running, failed });
        const content = (
          <>
            <span className={k('index')} aria-hidden="true">
              <StepMark state={state} index={i} vertical={vertical === true} />
            </span>
            <span className={k('label')}>{step}</span>
          </>
        );
        return (
          <li
            key={i}
            className={k('step', state === 'running' ? 'current' : state !== 'waiting' && state, state === 'running' && 'running')}
            aria-current={i === current ? 'step' : undefined}
            aria-busy={state === 'running' ? 'true' : undefined}
          >
            {state === 'done' && onPick ? (
              <button type="button" className={k('pick')} onClick={() => onPick(i)}>
                {content}
              </button>
            ) : (
              content
            )}
            {state === 'failed' && failed?.[i] ? <span className={k('note')}>{failed[i]}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}
