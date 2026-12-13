import { definePermissions } from '@launchwrighthq/rbac';

/** `audience.read`: the Audience page and its endpoints. */
export const audiencePermissions = definePermissions('audience', ['read']);
