import { runContract } from '@launchwrighthq/kernel/testing';
import type { DeployStep, RunContext } from '../drivers/step/contract.mts';
import { stepContract } from './step-contract.mts';

export interface DeployStepContractOptions {
  /** The run context of the step under test. Default: a value that holds `SECRET_MARK` for each key it requires. */
  context?: (step: DeployStep) => RunContext & { lines: string[] };
}

/**
 * Registers the deploy step contract for a step kind, built-in or of a project: a plan after an
 * apply says `unchanged`, requires() names its keys, and no key value reaches a log line, a plan
 * or a result. `factory` gives a new step for each case.
 */
export function runDeployStepContract(factory: () => DeployStep | Promise<DeployStep>, opts: DeployStepContractOptions = {}): void {
  runContract(stepContract(opts.context ? { context: opts.context } : {}), factory);
}
