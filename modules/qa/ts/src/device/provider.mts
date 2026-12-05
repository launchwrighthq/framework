import { CONFIG, provider } from '@launchwrighthq/kernel';
import { QA_TARGETS, type QaConfig } from '@launchwrighthq/qa-engine';
import { deviceTargets, withDevice } from '@launchwrighthq/qa-engine/device';

/**
 * Adds the device targets of the QA library to `QA_TARGETS` at boot. Boot fails with the cause
 * `qa.device.config` when key `qa.device` of config section `qa` is not valid. The library's own
 * `qaDeviceProvider` reads its vendored kernel tokens, so a framework app uses this one.
 */
export const qaDeviceProvider = provider({
  name: 'qa-device',
  requires: ['kernel', 'qa'],
  register: () => undefined,
  boot(app) {
    const config = withDevice(app.get(CONFIG).section<QaConfig>('qa'));
    app.get(QA_TARGETS).add(deviceTargets(config));
  },
});
