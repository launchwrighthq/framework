/** @jsxImportSource react */
// The Alert cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { Alert } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  critical: () => (
    <Alert tone="critical" title="Payments are off." action={<button>Open</button>}>
      No order can close.
    </Alert>
  ),
  icon: () => (
    <Alert icon={<svg id="own" />} title="New">
      Body
    </Alert>
  ),
  noIcon: () => <Alert icon={null}>Body</Alert>,
};
