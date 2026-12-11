// The local interfaces of the optional peer `deploy` of monitoring. The typecheck assigns the real
// deploy module to them, so a deploy change that breaks the `compose-ssh` target fails the gate.
import type { SshClient } from '@launchwrighthq/deploy';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { composeSshTargetConfig } from '../../../src/index.mts';
import type { DeployPeer, PeerSshClient } from '../../../src/services/peers.mts';

describe('the optional peer interfaces of monitoring', () => {
  it('matches the real deploy module and accepts each SSH key of sshCredentials', async () => {
    const real = await import('@launchwrighthq/deploy');
    const deploy: DeployPeer = real;
    expectTypeOf<SshClient>().toExtend<PeerSshClient>();
    expect(Object.keys(composeSshTargetConfig.shape)).toEqual(expect.arrayContaining(Object.keys(real.sshCredentials.shape)));
    // Each SSH key except `user` is only accepted here: the rule of deploy is the one check.
    const sshKeys = Object.keys(real.sshCredentials.shape).filter((k) => k !== 'user');
    expect(sshKeys.filter((k) => composeSshTargetConfig.shape[k as keyof typeof composeSshTargetConfig.shape].safeParse(Symbol('any')).success === false)).toEqual([]);
    expect(typeof deploy.writeRemote).toBe('function');
  });
});
