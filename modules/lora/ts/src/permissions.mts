// The permission leaves of `lora`.
import { definePermissions } from '@launchwrighthq/rbac';

/**
 * - `lora.read`: list and get the LoRAs of the tenant and the system LoRAs.
 * - `lora.write`: register a LoRA.
 * - `lora.review`: approve or reject a LoRA.
 *
 * A system LoRA needs the leaf in `SYSTEM_TENANT_ID`. Only a global assignment (or a system
 * actor) applies there, so a tenant role cannot write or review a system LoRA.
 */
export const loraPermissions = definePermissions('lora', ['read', 'write', 'review']);
