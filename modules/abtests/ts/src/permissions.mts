import { definePermissions } from '@launchwrighthq/rbac';

/** `abtests.read`: the tests and their results in the console. `abtests.write`: the split editor. */
export const abtestsPermissions = definePermissions('abtests', ['read', 'write']);
