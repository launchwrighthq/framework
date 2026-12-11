import { MACHINE_DEFAULTS, readMachineFile, upArgs } from '@launchwrighthq/tunnel';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import { joinOptions } from '../../../src/services/tailnet-instances.mts';

const FACTS = { machineDir: '/machine', hostName: 'Bench.example.test', nodeBinary: '/usr/bin/node', platform: 'linux' as const };

const FULL = {
  loginServer: 'https://control.example.test',
  machine: 'desk',
  nodeName: 'dev-{instance}-{machine}',
  tags: ['tag:phone'],
  brokerTags: ['tag:broker'],
};

const FULL_FILE = [
  `loginServer = "${FULL.loginServer}"`,
  `machine = "${FULL.machine}"`,
  `nodeName = "${FULL.nodeName}"`,
  `tags = ["${FULL.tags[0]}"]`,
  '[fleet]',
  `brokerTags = ["${FULL.brokerTags[0]}"]`,
].join('\n');

describe('joinOptions', () => {
  it('sends the login server, the node name, the tags and the auth key file of a full machine file', () => {
    const machine = readMachineFile(FULL_FILE, FACTS, parse);
    expect(upArgs(joinOptions(machine, { name: 'web', broker: false }, machine.authKeyFile))).toEqual([
      'up',
      `--login-server=${FULL.loginServer}`,
      `--hostname=dev-web-${FULL.machine}`,
      `--advertise-tags=${FULL.tags[0]}`,
      `--auth-key=file:${machine.authKeyFile}`,
    ]);
    expect(upArgs(joinOptions(machine, { name: 'hub', broker: true }))).toEqual(['up', `--login-server=${FULL.loginServer}`, `--hostname=dev-hub-${FULL.machine}`, `--advertise-tags=${FULL.brokerTags[0]}`]);
  });

  it('sends the default of each key with an empty machine file', () => {
    const machine = readMachineFile('', FACTS, parse);
    expect(upArgs(joinOptions(machine, { name: 'web', broker: false }))).toEqual(['up', `--login-server=${MACHINE_DEFAULTS.loginServer}`, '--hostname=web-bench', `--advertise-tags=${MACHINE_DEFAULTS.tags.join(',')}`]);
    expect(upArgs(joinOptions(machine, { name: 'hub', broker: true }))).toContain(`--advertise-tags=${MACHINE_DEFAULTS.fleet.brokerTags.join(',')}`);
  });

  it('refuses a node name that is no DNS label', () => {
    const machine = readMachineFile('nodeName = "{instance}_{machine}"', FACTS, parse);
    expect(() => joinOptions(machine, { name: 'web', broker: false })).toThrow(expect.objectContaining({ code: 'tunnel.tailnet.node-name' }));
  });
});
