/** @jsxImportSource solid-js */
// The Stepper cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { Stepper } from '../../../src/solid/index.mts';

const steps = ['Account', 'Plan', 'Pay'];

/** The picked step indexes of the `pick` case. */
export const picked: number[] = [];

export const cases: Record<string, () => JSX.Element> = {
  pick: () => <Stepper label="Setup" steps={steps} current={2} onPick={(index) => picked.push(index)} />,
  done: () => <Stepper label="Setup" steps={steps} current={0} done={[2]} />,
  failed: () => <Stepper label="Setup" steps={steps} current={2} failed={{ 1: 'The card was refused.' }} />,
  running: () => <Stepper label="Setup" steps={steps} current={1} running vertical />,
};
