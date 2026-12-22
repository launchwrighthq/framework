/** @jsxImportSource solid-js */
// The DeviceToggle cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { DeviceToggle } from '../../../src/solid/index.mts';

/** The picked devices. */
export const devices: string[] = [];

export const cases: Record<string, () => JSX.Element> = {
  deviceToggle: () => <DeviceToggle device="phone" onDevice={(device) => devices.push(device)} />,
};
