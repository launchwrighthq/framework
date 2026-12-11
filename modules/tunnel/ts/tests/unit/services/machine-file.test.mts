import { describe, expect, it } from 'vitest';
import { type MachineConfig, type MachineFacts, machineName, renderMachineFile, setLanAccess, setMachineKey } from '../../../src/index.mts';
import { readMachine } from '../../support/machine-file.mts';
import { rejection } from '../../support/stubs.mts';

const FACTS: MachineFacts = { machineDir: '/cfg/launchwright', hostName: 'Dev_Box.example.test', nodeBinary: '/opt/node/bin/node', platform: 'linux' };

const FULL = `loginServer = "https://control.example.test"
tailnet = "example-tailnet.ts.net"
machine = "bench"
nodeName = "{machine}-{instance}"
tags = ["tag:one", "tag:two"]
authKeyFile = "/keys/auth"
policyCredentialFile = "/keys/policy"
pipePrefix = "lw-"

[fleet]
brokerTags = ["tag:broker"]
hostTags = []
credentialFile = "/keys/api"
keyTtlSeconds = 600

[local]
address = "127.0.0.9"
node = "/usr/bin/node"
certMaxAgeHours = 6

[lan]
address = "192.0.2.10"
allow = ["192.0.2.21", "192.0.2.64/26"]
dnsHook = "/hooks/dns"
firewall = "none"
`;

const read = (text: string | null, facts: MachineFacts = FACTS): Promise<MachineConfig> => readMachine(text, facts);

describe('machineName', () => {
  it('takes the host name to its first dot, in lower case, with each other character as a dash', () => {
    expect(machineName('Dev_Box.example.test')).toBe('dev-box');
    expect(machineName('bench7')).toBe('bench7');
  });
});

describe('readMachineFile', () => {
  it('gives the default of each key for a file that does not exist', async () => {
    expect((await read(null))).toEqual({
      loginServer: 'https://controlplane.tailscale.com',
      tailnet: undefined,
      machine: 'dev-box',
      nodeName: '{instance}-{machine}',
      tags: ['tag:dev'],
      authKeyFile: '/cfg/launchwright/tailnet-authkey',
      policyCredentialFile: '/cfg/launchwright/tailnet-policy-credential',
      pipePrefix: 'dev-tailscale-',
      fleet: { brokerTags: ['tag:dev-broker'], hostTags: ['tag:dev-gpu'], credentialFile: '/cfg/launchwright/tailnet-api-credential', keyTtlSeconds: 900 },
      local: { address: '127.0.0.2', node: '/opt/node/bin/node', certMaxAgeHours: 12 },
      lan: { address: undefined, allow: [], dnsHook: undefined, firewall: 'auto' },
    });
  });

  it('gives the same defaults for an empty file', async () => {
    expect((await read(''))).toEqual((await read(null)));
  });

  it('reads each key that the file sets', async () => {
    expect((await read(FULL))).toEqual({
      loginServer: 'https://control.example.test',
      tailnet: 'example-tailnet.ts.net',
      machine: 'bench',
      nodeName: '{machine}-{instance}',
      tags: ['tag:one', 'tag:two'],
      authKeyFile: '/keys/auth',
      policyCredentialFile: '/keys/policy',
      pipePrefix: 'lw-',
      fleet: { brokerTags: ['tag:broker'], hostTags: [], credentialFile: '/keys/api', keyTtlSeconds: 600 },
      local: { address: '127.0.0.9', node: '/usr/bin/node', certMaxAgeHours: 6 },
      lan: { address: '192.0.2.10', allow: ['192.0.2.21', '192.0.2.64/26'], dnsHook: '/hooks/dns', firewall: 'none' },
    });
  });

  it('joins the default file paths with the separator of win32', async () => {
    const config = await read(null, { ...FACTS, machineDir: 'C:\\Users\\Dev User\\launchwright', platform: 'win32' });
    expect(config.authKeyFile).toBe('C:\\Users\\Dev User\\launchwright\\tailnet-authkey');
    expect(config.fleet.credentialFile).toBe('C:\\Users\\Dev User\\launchwright\\tailnet-api-credential');
  });

  it('fails on an unknown top key with the key and its line', async () => {
    const err = (await rejection(read('machine = "bench"\n\nlogin = "x"\n')));
    expect(err.code).toBe('tunnel.tailnet.config');
    expect(err.message).toBe('/cfg/launchwright/tailnet.toml: unknown key "login" on line 3. Delete it, or correct its name.');
    expect(err.context).toMatchObject({ key: 'login', line: 3 });
  });

  it('fails on an unknown key of a table with its full name and its line', async () => {
    const err = (await rejection(read('[fleet]\nhostTags = []\nkeyTtl = 5\n')));
    expect(err.context).toMatchObject({ key: 'fleet.keyTtl', line: 3 });
    expect((await rejection(read('tags = []\nlan.hook = "/x"\n'))).context).toMatchObject({ key: 'lan.hook', line: 2 });
  });

  it('fails on a tailnet with a leading dot with the key and its line', async () => {
    const err = await rejection(read('machine = "bench"\ntailnet = ".example-tailnet.ts.net"\n'));
    expect(err.code).toBe('tunnel.tailnet.config');
    expect(err.context).toMatchObject({ key: 'tailnet', line: 2 });
  });

  it('fails on a value of the wrong type with the key and its line', async () => {
    const err = (await rejection(read('machine = "bench"\ntags = "tag:dev"\n')));
    expect(err.code).toBe('tunnel.tailnet.config');
    expect(err.context).toMatchObject({ key: 'tags', line: 2 });
  });

  it('fails on text that is not TOML with tunnel.tailnet.config', async () => {
    const err = (await rejection(read('machine = \n')));
    expect(err.code).toBe('tunnel.tailnet.config');
    expect(err.message).toContain('/cfg/launchwright/tailnet.toml: not valid TOML');
  });
});

describe('renderMachineFile', () => {
  it('writes each key as a comment line, so a read gives the defaults again', async () => {
    const defaults = (await read(null));
    const text = renderMachineFile(defaults);
    expect((await read(text))).toEqual(defaults);
    const keys = text.split('\n').flatMap((line) => /^# ([A-Za-z.]+) = /.exec(line)?.[1] ?? []);
    expect(keys).toEqual([
      'loginServer', 'tailnet', 'machine', 'nodeName', 'tags', 'authKeyFile', 'policyCredentialFile', 'pipePrefix',
      'fleet.brokerTags', 'fleet.hostTags', 'fleet.credentialFile', 'fleet.keyTtlSeconds',
      'local.address', 'local.node', 'local.certMaxAgeHours',
      'lan.address', 'lan.allow', 'lan.dnsHook', 'lan.firewall',
    ]);
    expect(text).toContain('# machine = "dev-box"\n');
    expect(text).toContain('# tags = ["tag:dev"]\n');
  });

  it('gives a key line that sets the key when its comment mark goes', async () => {
    const text = renderMachineFile((await read(null))).replace('# fleet.keyTtlSeconds = 900', 'fleet.keyTtlSeconds = 60');
    expect((await read(text)).fleet.keyTtlSeconds).toBe(60);
  });
});

describe('setLanAccess', () => {
  const lan = { address: '192.0.2.10', allow: ['192.0.2.21', '192.0.2.64/26'] };

  it('adds dotted keys to a text with no table and keeps each other line', async () => {
    const source = '# my machine\nmachine = "bench"\n';
    const text = setLanAccess(source, lan);
    expect(text).toBe('# my machine\nmachine = "bench"\nlan.address = "192.0.2.10"\nlan.allow = ["192.0.2.21", "192.0.2.64/26"]\n');
    expect((await read(text)).lan).toMatchObject(lan);
  });

  it('writes the keys of a new file', async () => {
    expect((await read(setLanAccess('', lan))).lan).toMatchObject(lan);
  });

  it('replaces the keys inside a lan table, also an array over more lines', async () => {
    const source = '[fleet]\nkeyTtlSeconds = 60\n\n[lan]\naddress = "192.0.2.99"\nallow = [\n  "192.0.2.98", # old\n]\nfirewall = "none"\n';
    const text = setLanAccess(source, lan);
    expect(text).toBe('[fleet]\nkeyTtlSeconds = 60\n\n[lan]\naddress = "192.0.2.10"\nallow = ["192.0.2.21", "192.0.2.64/26"]\nfirewall = "none"\n');
    expect((await read(text))).toMatchObject({ fleet: { keyTtlSeconds: 60 }, lan: { ...lan, firewall: 'none' } });
  });

  it('adds a lan table after the other tables', async () => {
    const text = setLanAccess('machine = "bench"\n\n[fleet]\nkeyTtlSeconds = 60\n', lan);
    expect(text).toBe('machine = "bench"\n\n[fleet]\nkeyTtlSeconds = 60\n\n[lan]\naddress = "192.0.2.10"\nallow = ["192.0.2.21", "192.0.2.64/26"]\n');
    expect((await read(text))).toMatchObject({ machine: 'bench', fleet: { keyTtlSeconds: 60 }, lan });
  });

  it('keeps dotted lan keys at the top before the first table', async () => {
    const text = setLanAccess('lan.firewall = "none"\n\n[fleet]\nkeyTtlSeconds = 60\n', lan);
    expect((await read(text))).toMatchObject({ fleet: { keyTtlSeconds: 60 }, lan: { ...lan, firewall: 'none' } });
  });

  it('removes both keys and keeps the rest when the address is undefined', async () => {
    const source = 'machine = "bench"\nlan.address = "192.0.2.10"\nlan.allow = ["192.0.2.21"]\nlan.dnsHook = "/hooks/dns"\n';
    const text = setLanAccess(source, { address: undefined, allow: [] });
    expect(text).toBe('machine = "bench"\nlan.dnsHook = "/hooks/dns"\n');
    expect((await read(text)).lan).toEqual({ address: undefined, allow: [], dnsHook: '/hooks/dns', firewall: 'auto' });
  });
});

describe('setMachineKey', () => {
  it('puts the key line after its comment line in a rendered file', async () => {
    const text = setMachineKey(renderMachineFile(await read(null)), 'tailnet', 'example-tailnet.ts.net');
    expect(text).toContain('# tailnet = "<suffix>"\ntailnet = "example-tailnet.ts.net"\n');
    expect((await read(text)).tailnet).toBe('example-tailnet.ts.net');
  });

  it('replaces the line that sets the key and keeps each other line', () => {
    const text = setMachineKey('# mine\ntailnet = "old.ts.net"\n\n[lan]\nfirewall = "none"\n', 'tailnet', 'example-tailnet.ts.net');
    expect(text).toBe('# mine\ntailnet = "example-tailnet.ts.net"\n\n[lan]\nfirewall = "none"\n');
  });

  it('puts a new top key before the first table', async () => {
    const text = setMachineKey('[fleet]\nkeyTtlSeconds = 60\n', 'machine', 'bench');
    expect(text).toBe('machine = "bench"\n\n[fleet]\nkeyTtlSeconds = 60\n');
    expect(await read(text)).toMatchObject({ machine: 'bench', fleet: { keyTtlSeconds: 60 } });
  });
});
