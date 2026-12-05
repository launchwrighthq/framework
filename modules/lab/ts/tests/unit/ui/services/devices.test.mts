import { describe, expect, it } from 'vitest';
import { DEFAULT_DEVICES, labConfig } from '../../../../src/config.mts';
import { labDeviceList, qaLegDevices } from '../../../../src/ui/services/devices.mts';

const fold = { width: 673, height: 841, scale: 2.6 };

describe('labDeviceList', () => {
  it('lists the defaults, the config devices and the QA legs with a viewport', () => {
    const qa = { legs: { pixel: { surface: 'web', target: 'web', viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.6 }, bot: { surface: 'bot', target: 'bot' }, off: false } };
    const names = labDeviceList(labConfig.parse({ devices: { fold } }), qa).map((d) => d.name);
    expect(names).toEqual([...Object.keys(DEFAULT_DEVICES), 'fold', 'pixel']);
  });

  it('fails when a QA leg has the name of a lab device', () => {
    const qa = { legs: { fold: { surface: 'web', target: 'web', viewport: { width: 1, height: 1 } } } };
    expect(() => labDeviceList(labConfig.parse({ devices: { fold } }), qa)).toThrow(expect.objectContaining({ code: 'lab.devices.duplicate', context: { names: ['fold'] } }));
  });

  it('fails when a QA leg has the name of a default device', () => {
    const qa = { legs: { phone: { surface: 'web', target: 'web', viewport: { width: 1, height: 1 } } } };
    expect(() => labDeviceList(labConfig.parse({}), qa)).toThrow(expect.objectContaining({ code: 'lab.devices.duplicate' }));
  });
});

describe('qaLegDevices', () => {
  it('takes scale 1 for a leg without a scale factor', () => {
    expect(qaLegDevices({ legs: { wide: { viewport: { width: 1920, height: 1080 } } } })).toEqual({ wide: { width: 1920, height: 1080, scale: 1 } });
  });
});
