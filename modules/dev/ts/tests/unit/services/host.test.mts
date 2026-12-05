import { describe, expect, it } from 'vitest';
import { isWsl, watchPolling, windowsMount } from '../../../src/index.mts';
import { LINUX, WSL2 } from '../../support/host.mts';

describe('WSL polling detection', () => {
  it('knows WSL by its kernel and a Windows drive by its mount type', () => {
    expect(isWsl(WSL2)).toBe(true);
    expect(isWsl(LINUX)).toBe(false);
    expect(isWsl({ ...WSL2, platform: 'darwin' })).toBe(false);
    expect(windowsMount('/mnt/c/work/shop', WSL2.mounts)).toBe('/mnt/c');
    expect(windowsMount('/mnt/my drive/shop', WSL2.mounts)).toBe('/mnt/my drive');
    expect(windowsMount('/mnt/c/linux/shop', WSL2.mounts)).toBeUndefined();
    expect(windowsMount('/mnt/cache/shop', WSL2.mounts)).toBeUndefined();
    expect(windowsMount('/home/dev/shop', WSL2.mounts)).toBeUndefined();
  });

  it('polls under WSL on a Windows drive only, unless the config forces it', () => {
    const onDrive = watchPolling('auto', '/mnt/c/work/shop', WSL2);
    expect(onDrive.polling).toBe(true);
    expect(onDrive.reason).toContain('/mnt/c');
    expect(watchPolling('auto', '/home/dev/shop', WSL2)).toEqual({ polling: false });
    expect(watchPolling('auto', '/mnt/c/shop', LINUX)).toEqual({ polling: false });
    expect(watchPolling('on', '/home/dev/shop', LINUX)).toEqual({ polling: true });
    expect(watchPolling('off', '/mnt/c/shop', WSL2)).toEqual({ polling: false });
  });
});
