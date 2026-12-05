import { z } from '@launchwrighthq/kernel';
import type { EdgeDriver } from '../../services/driver.mts';
import type { EdgeState } from '../../services/state.mts';

/** The version of the `customHostnames` driver interface. A breaking change bumps it. */
export const CUSTOM_HOSTNAMES_SPEC_VERSION = '1';

/** `[customHostnames]` settings: the hostnames of customers that must have a certificate. */
export const customHostnamesSettings = z.strictObject({
  hostnames: z.array(z.string().regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i, 'must be a hostname')).min(1),
});
export type CustomHostnamesSettings = z.infer<typeof customHostnamesSettings>;

export function customHostnamesState(s: CustomHostnamesSettings): EdgeState {
  return Object.fromEntries(s.hostnames.map((h) => [`hostname ${h}`, 'present']));
}

export type CertificateState = 'none' | 'pending' | 'issued' | 'failed';

export interface HostnameStatus {
  hostname: string;
  /** False when the provider does not have the hostname. */
  exists: boolean;
  certificate: CertificateState;
}

/** Hostnames of customers with a managed TLS certificate. */
export interface CustomHostnamesDriver extends EdgeDriver<CustomHostnamesSettings> {
  status(hostname: string): Promise<HostnameStatus>;
}
