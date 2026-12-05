import { describe, expect, it } from 'vitest';
import { inhibitCommand, SleepLock } from '../../../src/index.mts';
import { fakeSpawner, LINUX, WSL2 } from '../../support/host.mts';

describe('sleep lock', () => {
  it('picks systemd-inhibit, caffeinate, or powershell.exe on the Windows host under WSL', () => {
    expect(inhibitCommand(LINUX, 'gpu rents machines')).toEqual([
      'systemd-inhibit',
      ['--what=sleep:idle', '--who=lw dev', '--why=gpu rents machines', '--mode=block', 'sleep', 'infinity'],
    ]);
    expect(inhibitCommand({ ...LINUX, platform: 'darwin' }, 'x')).toEqual(['caffeinate', ['-i', '-s']]);
    expect(inhibitCommand(WSL2, 'x')?.[0]).toBe('powershell.exe');
    expect(inhibitCommand(WSL2, 'x')?.[1].at(-1)).toContain('SetThreadExecutionState');
    expect(inhibitCommand({ ...LINUX, platform: 'win32' }, 'x')).toBeNull();
  });

  it('holds while a surface rents, lets go at the handover, and warns once when the command is lost', () => {
    const lines: string[] = [];
    const fake = fakeSpawner();
    const lock = new SleepLock({ host: LINUX, spawn: fake.spawn, log: (l) => lines.push(l) });
    lock.update([]);
    expect(fake.spawned).toHaveLength(0);
    lock.update(['gpu']);
    lock.update(['gpu']);
    expect(fake.spawned).toHaveLength(1);
    expect(lock.held).toBe(true);
    lock.update([]);
    expect(lock.held).toBe(false);
    expect(fake.spawned[0]!.child.killed).toEqual(['SIGTERM']);
    lock.update(['gpu']);
    fake.spawned[1]!.child.emit('error', new Error('spawn systemd-inhibit ENOENT'));
    lock.update(['gpu']);
    expect(fake.spawned).toHaveLength(2);
    expect(lines).toEqual([
      'sleep lock held: gpu rents machines',
      'sleep lock released: no surface rents machines now',
      'sleep lock held: gpu rents machines',
      'sleep lock lost: systemd-inhibit cannot start (spawn systemd-inhibit ENOENT). This machine may sleep while gpu rents machines',
    ]);
  });
});
