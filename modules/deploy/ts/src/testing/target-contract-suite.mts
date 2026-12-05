import { runContract } from '@launchwrighthq/kernel/testing';
import type { DeployTarget } from '../drivers/target/contract.mts';
import { targetContract, type TargetScenario } from './contract.mts';

export interface TargetContractOptions {
  /** Sets the scenario of the driver's world: a fake host, a stubbed API or the driver's own fields. Default: nothing to set. */
  arrange?: (target: DeployTarget, scenario: TargetScenario) => void | Promise<void>;
}

/**
 * Registers the deploy target contract that every built-in target passes, for a target driver of
 * a project that `TargetManager.extend` adds. `factory` gives a new target for each case.
 */
export function runTargetContract(factory: () => DeployTarget | Promise<DeployTarget>, opts: TargetContractOptions = {}): void {
  runContract(targetContract({ arrange: opts.arrange ?? (() => undefined) }), factory);
}
