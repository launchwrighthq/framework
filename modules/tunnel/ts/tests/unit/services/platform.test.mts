import { describe, expect, it } from 'vitest';
import { daemonPidFile, exitStopStep, instanceEndpoint, instanceStateDir, platformOf, stopStep, toolSpawnOptions } from '../../../src/index.mts';

const ROOT = '/state/dev-tailscale';
const WIN_ROOT = 'C:\\Users\\Dev User\\state\\dev-tailscale';
const PREFIX = 'dev-tailscale-';

describe('platformOf', () => {
  it.each([
    ['linux', 'linux'],
    ['darwin', 'darwin'],
    ['win32', 'win32'],
    ['freebsd', 'linux'],
  ])('maps the process platform %s to %s', (name, platform) => {
    expect(platformOf(name)).toBe(platform);
  });
});

describe('instanceEndpoint', () => {
  it.each(['linux', 'darwin'] as const)('gives the Unix socket inside the state folder on %s', (platform) => {
    expect(instanceEndpoint(platform, ROOT, 'shop-web', PREFIX)).toBe('/state/dev-tailscale/shop-web/tailscaled.sock');
  });

  it('gives a named pipe with the pipe prefix on win32', () => {
    expect(instanceEndpoint('win32', WIN_ROOT, 'shop-web', PREFIX)).toBe('\\\\.\\pipe\\dev-tailscale-shop-web');
    expect(instanceEndpoint('win32', WIN_ROOT, 'shop-web', 'lw-')).toBe('\\\\.\\pipe\\lw-shop-web');
  });
});

describe('instanceStateDir', () => {
  it.each(['linux', 'darwin'] as const)('joins the root and the instance with a slash on %s', (platform) => {
    expect(instanceStateDir(platform, ROOT, 'shop')).toBe('/state/dev-tailscale/shop');
    expect(daemonPidFile(platform, ROOT, 'shop')).toBe('/state/dev-tailscale/shop/lw-daemon.pid');
  });

  it('keeps the drive letter and the space of a Windows root', () => {
    expect(instanceStateDir('win32', WIN_ROOT, 'shop')).toBe('C:\\Users\\Dev User\\state\\dev-tailscale\\shop');
    expect(daemonPidFile('win32', WIN_ROOT, 'shop')).toBe('C:\\Users\\Dev User\\state\\dev-tailscale\\shop\\lw-daemon.pid');
  });
});

describe('stopStep', () => {
  it.each(['linux', 'darwin'] as const)('signals the process group on %s, SIGTERM then SIGKILL', (platform) => {
    expect(stopStep(platform, 4242, 'ask')).toEqual({ kind: 'signal', pid: -4242, signal: 'SIGTERM' });
    expect(stopStep(platform, 4242, 'force')).toEqual({ kind: 'signal', pid: -4242, signal: 'SIGKILL' });
  });

  it('runs taskkill on the process tree on win32, then the same with /F', () => {
    expect(stopStep('win32', 4242, 'ask')).toEqual({ kind: 'run', file: 'taskkill', args: ['/PID', '4242', '/T'] });
    expect(stopStep('win32', 4242, 'force')).toEqual({ kind: 'run', file: 'taskkill', args: ['/PID', '4242', '/T', '/F'] });
  });
});

describe('exitStopStep', () => {
  it('asks the process group on linux and darwin, and forces the tree on win32', () => {
    expect(exitStopStep('linux', 77)).toEqual({ kind: 'signal', pid: -77, signal: 'SIGTERM' });
    expect(exitStopStep('darwin', 77)).toEqual({ kind: 'signal', pid: -77, signal: 'SIGTERM' });
    expect(exitStopStep('win32', 77)).toEqual({ kind: 'run', file: 'taskkill', args: ['/PID', '77', '/T', '/F'] });
  });
});

describe('toolSpawnOptions', () => {
  it('detaches a tool into its own process group on linux and darwin only', () => {
    expect(toolSpawnOptions('linux')).toEqual({ detached: true, windowsHide: true });
    expect(toolSpawnOptions('darwin')).toEqual({ detached: true, windowsHide: true });
    expect(toolSpawnOptions('win32')).toEqual({ detached: false, windowsHide: true });
  });
});
