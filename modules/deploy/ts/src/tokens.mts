import { token } from '@launchwrighthq/kernel';
import type { DeployService } from './services/deployer.mts';
import type { DeployStepManager, ServerManager, TargetManager } from './services/managers.mts';

/** The deploy target manager. */
export const DEPLOY_TARGETS = token<TargetManager>('deploy.target');
/** The server provider manager. */
export const DEPLOY_SERVERS = token<ServerManager>('deploy.server');
/** The deploy service: plan, apply, status, rollback, tenants and the autoscaler of the targets file. */
export const DEPLOY = token<DeployService>('deploy');
/** The deploy step kinds of `lw deploy run`. A project provider adds a kind with `extend`. */
export const DEPLOY_STEPS = token<DeployStepManager>('deploy.step');
