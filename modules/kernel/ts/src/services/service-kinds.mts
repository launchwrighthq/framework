/**
 * The local service kinds that `dev` and `testing` know by name. Each has a default image, port and
 * env. A service of any other name gives its own image.
 */
export const SERVICE_KINDS = ['postgres', 'redis', 'rabbitmq', 'minio'] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];

/** True for the name of a known service kind. */
export function isServiceKind(name: string): name is ServiceKind {
  return (SERVICE_KINDS as readonly string[]).includes(name);
}
