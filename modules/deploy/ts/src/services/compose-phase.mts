// A release phase of a compose target: a release that pulls, starts and gates some of its services only.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { ContainerStatus, Release } from '../drivers/target/contract.mts';
import { countsForDigest } from './compose-apps.mts';
import type { ComposeSettings } from './compose.mts';
import type { DigestGate } from './rollout.mts';
import { shq } from './ssh.mts';

/** The settings that a phase reads. */
type PhaseSettings = Pick<ComposeSettings, 'target' | 'services' | 'extras' | 'primaryApp'>;

/**
 * The services that a release starts, or undefined when it starts every service. Throws
 * `deploy.step.release.services` for a name that is neither an app service nor an extra service of
 * the target.
 */
export function phaseServices(s: PhaseSettings, release: Release): readonly string[] | undefined {
  const names = release.services;
  if (names === undefined) return undefined;
  const known = [...Object.keys(s.services), ...Object.keys(s.extras)];
  const unknown = names.filter((n) => !known.includes(n));
  if (names.length === 0 || unknown.length > 0) {
    throw new LaunchwrightError('deploy.step.release.services', `target ${s.target} has no service ${unknown.join(', ') || '(empty list)'} (services: ${known.join(', ') || 'none'})`, {
      context: { target: s.target, services: [...unknown] },
    });
  }
  return names;
}

/** The service names that end a `docker compose pull` or `up` line, or nothing for every service. */
export function serviceArgs(names: readonly string[] | undefined): string {
  return names === undefined ? '' : ` ${names.map(shq).join(' ')}`;
}

/**
 * The start of a phase: `up -d --no-deps <names>` with the Compose file of the release. It
 * leaves the other containers as they run, and it keeps `current`, so the node still names the
 * release that its last full start gave.
 */
export function phaseUpCommand(dir: string, compose: string, names: readonly string[]): string {
  return `cd ${shq(dir)} && ${compose} up -d --no-deps${serviceArgs(names)}`;
}

/**
 * The digest gates of a release. A phase checks the release digest only when it starts a service
 * that counts for the node digest, and the image of each app only when it starts a service of
 * that app. An extra service has no build digest.
 */
export function phaseDigestGate(s: PhaseSettings, release: Release): DigestGate {
  const names = phaseServices(s, release);
  if (names === undefined) return { primary: true, release };
  const started = names.flatMap((n) => (s.services[n] === undefined ? [] : [s.services[n]]));
  const primary = started.some((svc) => countsForDigest(s, svc));
  if (release.apps === undefined) return { primary, release };
  const apps = new Set(started.flatMap((svc) => (svc.app === undefined ? [] : [svc.app])));
  return { primary, release: { ...release, apps: Object.fromEntries(Object.entries(release.apps).filter(([app]) => apps.has(app))) } };
}

/** True when every container of each named service runs, and each that has a health check is healthy. */
export function containersHealthy(names: readonly string[], containers: readonly ContainerStatus[]): boolean {
  return names.every((name) => {
    const mine = containers.filter((c) => c.service === name);
    return mine.length > 0 && mine.every((c) => c.state === 'running' && (c.health === null || c.health === 'healthy'));
  });
}
