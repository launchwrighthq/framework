/** @jsxImportSource solid-js */
// The CodePanel cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { CodePanel } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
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
