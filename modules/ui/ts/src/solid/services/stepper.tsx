/** @jsxImportSource solid-js */
import { For, Show, type JSX } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import Check from 'lucide-solid/icons/check';
import Circle from 'lucide-solid/icons/circle';
import CircleCheck from 'lucide-solid/icons/circle-check';
import CircleDot from 'lucide-solid/icons/circle-dot';
import CircleX from 'lucide-solid/icons/circle-x';
import X from 'lucide-solid/icons/x';
import { type StepState, stepState } from '../../services/step-state.mts';
import { cx, useKitClass } from './context.tsx';
import { Spinner } from './spinner.tsx';
import '../../services/kit-css/stepper.css';

export interface StepperProps {
  steps: readonly JSX.Element[];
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
  failed?: Readonly<Record<number, JSX.Element>> | undefined;
  /** Default `md`. */
  size?: 'sm' | 'md' | undefined;
  /** One step per line with a state icon, for the progress of a job. */
  vertical?: boolean | undefined;
  class?: string;
}

const ICONS = { done: CircleCheck, current: CircleDot, failed: CircleX, waiting: Circle } as const;

/** The mark of one step: a state icon in a column, else a number that turns into a tick or a cross. */
function StepMark(props: { state: StepState; index: number; vertical: boolean }): JSX.Element {
  return (
    <>
      {props.state === 'running' ? (
        <Spinner size="sm" />
      ) : props.vertical ? (
        <Dynamic component={ICONS[props.state]} />
      ) : props.state === 'done' ? (
        <Check />
      ) : props.state === 'failed' ? (
        <X />
      ) : (
        props.index + 1
      )}
    </>
  );
}

/** One step: its mark and its text, and the message of a failure. A done step can be a button. */
function Step(props: { index: number; text: JSX.Element; stepper: StepperProps }): JSX.Element {
  const k = useKitClass('stepper');
  const state = (): StepState => stepState(props.index, props.stepper);
  const Content = (): JSX.Element => (
    <>
      <span class={k('index')} aria-hidden="true">
        <StepMark state={state()} index={props.index} vertical={props.stepper.vertical === true} />
      </span>
      <span class={k('label')}>{props.text}</span>
    </>
  );
  return (
    <li
      class={k('step', state() === 'running' ? 'current' : state() !== 'waiting' && state(), state() === 'running' && 'running')}
      aria-current={props.index === props.stepper.current ? 'step' : undefined}
      aria-busy={state() === 'running' ? 'true' : undefined}
    >
      <Show when={state() === 'done' && props.stepper.onPick} fallback={<Content />}>
        <button type="button" class={k('pick')} onClick={() => props.stepper.onPick?.(props.index)}>
          <Content />
        </button>
      </Show>
      <Show when={state() === 'failed' && props.stepper.failed?.[props.index]}>
        <span class={k('note')}>{props.stepper.failed?.[props.index]}</span>
      </Show>
    </li>
  );
}

/** The steps of a flow. Done steps are marked, and the current step is `aria-current="step"`. */
export function Stepper(props: StepperProps): JSX.Element {
  const k = useKitClass('stepper');
  return (
    <ol aria-label={props.label} class={cx(k('root', props.size === 'sm' && 'sm', props.vertical && 'vertical'), props.class)}>
      <For each={props.steps}>{(step, i) => <Step index={i()} text={step} stepper={props} />}</For>
    </ol>
  );
}
