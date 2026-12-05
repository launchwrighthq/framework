// The actor and the tenant of a row that no user and no tenant own, such as a job. Python twin: `services/system.py`.
import { type Actor as KernelActor, LaunchwrightError } from '@launchwrighthq/kernel';

/** The tenant of a row that belongs to no tenant: the nil UUID. */
export const SYSTEM_TENANT_ID = '00000000-0000-0000-0000-000000000000';

/** Who acts: `Actor` of the kernel. */
export type Actor = KernelActor;

export const Actor = {
  /**
   * The actor of a job or a command of the project named `name`: user id `system:<name>`,
   * tenant `SYSTEM_TENANT_ID` and channel `system`. An empty name throws `audit.record.invalid`.
   */
  system(name: string): KernelActor {
    if (typeof name !== 'string' || name.trim() === '') {
      throw new LaunchwrightError('audit.record.invalid', 'A system actor needs a non-empty name.', { context: { field: 'name' } });
    }
    return { userId: `system:${name}`, tenantId: SYSTEM_TENANT_ID, via: 'system' };
  },
};
