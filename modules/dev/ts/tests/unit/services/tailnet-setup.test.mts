import { MACHINE_DEFAULTS, readMachineFile } from '@launchwrighthq/tunnel';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import { POLICY_OWNER, tailnetPolicy } from '../../../src/services/tailnet-setup.mts';

const FACTS = { machineDir: '/machine', hostName: 'bench', nodeBinary: '/usr/bin/node', platform: 'linux' as const };

describe('tailnetPolicy', () => {
  it('lets the owner reach both instance tags and a host reach the broker ports only', () => {
    const [dev] = MACHINE_DEFAULTS.tags;
    const [broker] = MACHINE_DEFAULTS.fleet.brokerTags;
    const [host] = MACHINE_DEFAULTS.fleet.hostTags;
    expect(tailnetPolicy(readMachineFile(null, FACTS, parse), [443])).toEqual({
      tagOwners: { [dev]: [POLICY_OWNER], [broker]: [POLICY_OWNER], [host]: [POLICY_OWNER] },
      grants: [
        { src: [POLICY_OWNER], dst: [dev, broker], ip: ['*'] },
        { src: [host], dst: [broker], ip: ['tcp:443'] },
      ],
    });
  });

  it('grants a host every HTTPS port, so a broker on a second port stays reachable', () => {
    // A broker daemon that already serves one tunnel gets the next free port, such as 8443.
    const policy = tailnetPolicy(readMachineFile(null, FACTS, parse), [443, 8443, 10000]) as { grants: Array<{ ip: string[] }> };
    expect(policy.grants[1]!.ip).toEqual(['tcp:443', 'tcp:8443', 'tcp:10000']);
  });

  it('uses the tags of the machine file', () => {
    const machine = readMachineFile('tags = ["tag:phone"]\n[fleet]\nhostTags = ["tag:rented"]', FACTS, parse);
    const policy = tailnetPolicy(machine, [8443]) as { tagOwners: Record<string, string[]>; grants: Array<{ src: string[] }> };
    expect(Object.keys(policy.tagOwners)).toEqual(['tag:phone', ...MACHINE_DEFAULTS.fleet.brokerTags, 'tag:rented']);
    expect(policy.grants[1]!.src).toEqual(['tag:rented']);
  });
});
