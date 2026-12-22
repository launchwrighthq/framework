/** @jsxImportSource react */
// The CodePanel cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { CodePanel } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  tabs: () => (
    <CodePanel
      label="List the users"
      tabs={[
        { id: 'curl', label: 'curl', code: 'curl /v1/users' },
        { id: 'node', label: 'Node', code: "fetch('/v1/users')" },
      ]}
      defaultTab="node"
    />
  ),
};
