// The broker of a run on a dev tailnet instance: the refusals before any service starts, and
// the join input that each rented host of the run gets through the fleet planner.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { addCommand, type InstancePlace, instanceRef, type MachineConfig } from '@launchwrighthq/tunnel';
import { secretFile } from './tailnet-machine.mts';
import type { DriverChoice } from './tunnel-driver.mts';

/** What the fleet control process needs to make one join key per rented host. */
export interface FleetJoin {
  /** The API credential file. The control process reads it at each key call. */
  credentialFile: string;
  /** The control server that a host joins. */
  loginServer: string;
  /** The tags of a host that joins. */
  tags: string[];
  keyTtlSeconds: number;
}

export interface BrokerTailnet {
  /** The surface of the broker, such as `<module>.broker`. */
  surface: string;
  /** The driver choice of the broker. Its driver builds the `tailscale` driver. */
  choice: DriverChoice;
  machine: MachineConfig;
  place: InstancePlace;
}

function refusal(message: string, context: Record<string, unknown>): LaunchwrightError {
  return new LaunchwrightError('dev.fleet.tailnet', message, { context });
}

/**
 * The join input of a run whose broker opens on a dev tailnet instance. Throws `dev.fleet.tailnet`
 * with the fix: the broker has no instance, the instance has no state folder, the API credential
 * file is missing, or another account can read it (Linux and macOS).
 */
export async function brokerJoin(b: BrokerTailnet): Promise<FleetJoin> {
  const { surface, machine } = b;
  const instance = b.choice.instance;
  if (instance === undefined) {
    throw refusal(
      `The broker ${surface} uses the tailscale driver with no instance, and a rented host cannot reach the system tailscaled. Set dev.processes.${surface}.tunnelInstance and run "lw dev tailnet add", or give the broker a public tunnelDriver.`,
      { surface },
    );
  }
  const ref = instanceRef(b.place, instance);
  if ((await pathKind(ref.stateDir)) !== 'dir') {
    throw refusal(`The broker instance ${instance} has no state folder at ${ref.stateDir}. Run "${addCommand(instance)}".`, { surface, instance, stateDir: ref.stateDir });
  }
  const file = machine.fleet.credentialFile;
  const credential = await secretFile(file, b.place.platform);
  if (credential.state === 'missing') {
    throw refusal(
      `The API credential file ${file} of the host join does not exist. Make an OAuth client of the tailnet that creates keys for ${machine.fleet.hostTags.join(', ')}, and write its secret into that file with mode 0600.`,
      { surface, instance, file },
    );
  }
  if (credential.state === 'wide') {
    throw refusal(`The API credential file ${file} has mode ${credential.mode}, so another account can read it. Run "chmod 600 ${file}".`, { surface, instance, file, mode: credential.mode });
  }
  return { credentialFile: file, loginServer: machine.loginServer, tags: [...machine.fleet.hostTags], keyTtlSeconds: machine.fleet.keyTtlSeconds };
}
