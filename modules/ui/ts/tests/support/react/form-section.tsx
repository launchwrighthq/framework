/** @jsxImportSource react */
// The FormSection cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { FormSection } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  formSection: () => <FormSection title="Reminders">Fields</FormSection>,
  card: () => (
    <FormSection title="Reminders" variant="card" level={2} columns={2} info="By email." action={<button>Reset</button>}>
      Fields
    </FormSection>
  ),
  infoNode: () => (
    <FormSection title="Reminders" info={<em>Paused</em>}>
      Fields
    </FormSection>
  ),
};
