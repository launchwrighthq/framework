import { createApp } from '@launchwrighthq/kernel';
import { QA_TARGETS } from '@launchwrighthq/qa-engine';
import { describe, expect, it } from 'vitest';
import { qaDeviceProvider } from '../../../src/device/provider.mts';
import { qaProvider } from '../../../src/provider.mts';

function app(qa: Record<string, unknown>) {
  return createApp({ providers: [qaProvider, qaDeviceProvider], config: { qa }, env: 'local' });
}

describe('qaDeviceProvider', () => {
  it('adds the device targets of the library to the target registry at boot', async () => {
    const a = app({});
    await a.boot();
    expect(a.get(QA_TARGETS).names()).toEqual(['android-adb', 'android-emulator', 'browserstack', 'fake', 'ios-simulator', 'ios-webkit', 'playwright']);
    await a.shutdown();
  });

  it('fails boot with the cause qa.device.config when a rig has an unknown transport', async () => {
    await expect(app({ device: { rigs: { lab: { transport: 'carrier-pigeon' } } } }).boot()).rejects.toMatchObject({
      code: 'kernel.boot',
      cause: expect.objectContaining({ code: 'qa.device.config' }),
    });
  });
});
