/** @jsxImportSource react */
// The DeviceToggle cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { DeviceToggle } from '../../../src/react/index.mts';

/** The picked devices. */
export const devices: string[] = [];

export const cases: Record<string, () => ReactNode> = {
  deviceToggle: () => <DeviceToggle device="phone" onDevice={(device) => devices.push(device)} />,
};
