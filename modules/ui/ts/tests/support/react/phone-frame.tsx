/** @jsxImportSource react */
// The PhoneFrame and DesktopFrame cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { DesktopFrame, PhoneFrame } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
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
