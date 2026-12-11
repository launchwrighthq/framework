import type { MachineConfig, Platform } from '../../src/index.mts';
import { readMachineFile } from '../../src/index.mts';
import type { LocalAccessSettings, ServiceSettings } from '../../src/services/local-access-api.mts';

/** The machine folder of each platform in the tests. */
export const MACHINE_DIR: Record<Platform, string> = { linux: '/machine', darwin: '/machine', win32: 'C:\\machine' };

/** A machine config with LAN access on for two allowed entries. */
export function makeMachine(platform: Platform, lan: Partial<MachineConfig['lan']> = {}): MachineConfig {
  const base = readMachineFile(null, { machineDir: MACHINE_DIR[platform], hostName: 'bench.example.test', nodeBinary: platform === 'win32' ? 'C:\\node\\node.exe' : '/usr/bin/node', platform }, () => ({}));
  return { ...base, lan: { address: '192.0.2.10', allow: ['192.0.2.20', '198.51.100.0/24'], dnsHook: undefined, firewall: 'auto', ...lan } };
}

/** The machine facts of a command on `platform`, with one HTTPS port. */
export function makeSettings(platform: Platform, overrides: Partial<LocalAccessSettings> = {}): LocalAccessSettings {
  return { platform, user: 'dev', machineDir: MACHINE_DIR[platform], ports: [443], iptables: platform === 'linux' ? '/usr/sbin/iptables' : undefined, ...overrides };
}

/** The service settings of `platform` with LAN access on. */
export function makeService(platform: Platform, overrides: Partial<ServiceSettings> = {}): ServiceSettings {
  const posix = platform !== 'win32';
  const dir = MACHINE_DIR[platform];
  const file = (name: string): string => (posix ? `${dir}/${name}` : `${dir}\\${name}`);
  return {
    platform,
    user: 'dev',
    node: posix ? '/usr/bin/node' : 'C:\\node\\node.exe',
    program: file('local-access.mjs'),
    configFile: file('local-access.json'),
    logFile: file('local-access.log'),
    address: '127.0.0.2',
    ports: [443],
    lan: { address: '192.0.2.10', allow: ['192.0.2.20', '198.51.100.0/24'], firewall: 'auto' },
    iptables: platform === 'linux' ? '/usr/sbin/iptables' : undefined,
    machineDir: dir,
    ...overrides,
  };
}
