// The `env` keys of the image services of a run: every surface gets them.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type ComposeService, isLoopback } from './compose.mts';

const PORT_REF = /\{port\.([a-z][a-z0-9_-]*)\}/g;

/**
 * The `env` keys of the started image services, with `{port.<name>}` as the host port. The env
 * file wins when it sets the key to an address that is not on this machine. Throws
 * `dev.services.port` for a `{port.<name>}` that names no port of the service.
 */
export function imageServiceEnv(services: ComposeService[], values: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of services) {
    for (const [key, template] of Object.entries(s.keys?.env ?? {})) {
      if (Object.hasOwn(values, key) && !isLoopback(values[key])) continue;
      out[key] = template.replace(PORT_REF, (_m, name: string) => {
        const port = s.keys!.ports.find((p) => p.name === name);
        if (port === undefined) {
          throw new LaunchwrightError('dev.services.port', `Service ${s.name} sets ${key} with {port.${name}}, and it has no port ${name}. Ports: ${s.keys!.ports.map((p) => p.name).join(', ') || 'none'}.`, { context: { service: s.name, key, port: name } });
        }
        return String(port.host);
      });
    }
  }
  return out;
}
