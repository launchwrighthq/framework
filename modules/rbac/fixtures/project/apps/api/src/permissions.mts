// The permission leaves of a project.
import { definePermissions } from '../../../../../ts/src/index.mts';

export default definePermissions('notes', ['read', 'write', 'publish']);

export const reports = definePermissions('reports', ['export']);

/** Not a permission set. `lw rbac types` skips it. */
export const label = 'notes';
