/** @jsxImportSource solid-js */
// The Alert cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { Alert } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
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
