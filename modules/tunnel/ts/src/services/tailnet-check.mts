// The recorded tailnet: each instance must sit on the tailnet that machine key `tailnet` names.
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The fix of an instance on another tailnet. `command` is `lw-tailnet` or `lw dev tailnet`. */
export function otherTailnetFix(command: string, instance: string): string {
  return `Run "${command} remove ${instance}", then "${command} add ${instance}".`;
}

/**
 * Throws `tunnel.tailnet.other` when instance `instance` sits on a tailnet other than `tailnet`.
 * `suffix` is the MagicDNS suffix of its node. Without a recorded tailnet it checks nothing.
 */
export function requireTailnet(command: string, instance: string, suffix: string | undefined, tailnet: string | undefined): void {
  if (tailnet === undefined || suffix === tailnet) return;
  throw new LaunchwrightError(
    'tunnel.tailnet.other',
    `Instance ${instance} is on the tailnet ${suffix ?? '(unknown)'}, and the machine file names the tailnet ${tailnet}. ${otherTailnetFix(command, instance)}`,
    { context: { instance, suffix, tailnet } },
  );
}
