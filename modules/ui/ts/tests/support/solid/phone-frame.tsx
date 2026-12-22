/** @jsxImportSource solid-js */
// The PhoneFrame and DesktopFrame cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { DesktopFrame, PhoneFrame } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  phoneFrame: () => (
    <PhoneFrame width={320} height={568}>
      Page
    </PhoneFrame>
  ),
  noIsland: () => <PhoneFrame island={false} />,
  desktopFrame: () => (
    <DesktopFrame width={1000} height={600}>
      Page
    </DesktopFrame>
  ),
};
