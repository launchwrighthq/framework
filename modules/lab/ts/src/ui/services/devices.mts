// The devices of the Lab UI: the defaults, `lab.devices` over them, and each QA leg that has a
// viewport, under the leg name. A QA leg may not reuse the name of a lab device.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type LabConfig, type LabDevice, labDevices } from '../../config.mts';

export interface LabDeviceEntry extends LabDevice {
  name: string;
}

/** The part of a QA leg (config section `qa`, `legs.<name>`) that the lab reads. `false` turns a leg off. */
interface QaLeg {
  viewport?: { width: number; height: number };
  deviceScaleFactor?: number;
}

function isLeg(value: unknown): value is QaLeg {
  return typeof value === 'object' && value !== null;
}

/** The QA legs of the parsed config section `qa` that have a viewport, as devices. */
export function qaLegDevices(qa: unknown): Record<string, LabDevice> {
  const legs = (qa as { legs?: Record<string, unknown> } | null | undefined)?.legs ?? {};
  const out: Record<string, LabDevice> = {};
  for (const [name, leg] of Object.entries(legs)) {
    if (!isLeg(leg) || leg.viewport === undefined) continue;
    out[name] = { width: leg.viewport.width, height: leg.viewport.height, scale: leg.deviceScaleFactor ?? 1 };
  }
  return out;
}

/**
 * Every device of the Lab UI, the defaults first. Throws `lab.devices.duplicate` when a QA leg
 * has the name of a default or `lab.devices` device.
 */
export function labDeviceList(cfg: Pick<LabConfig, 'devices'>, qa?: unknown): LabDeviceEntry[] {
  const own = labDevices(cfg);
  const legs = qaLegDevices(qa);
  const twice = Object.keys(legs).filter((name) => name in own);
  if (twice.length > 0) {
    throw new LaunchwrightError(
      'lab.devices.duplicate',
      `Device name ${twice.join(', ')} is both a lab device and a QA leg with a viewport. Rename the key in lab.devices or in qa.legs.`,
      { context: { names: twice } },
    );
  }
  return Object.entries({ ...own, ...legs }).map(([name, device]) => ({ name, ...device }));
}
