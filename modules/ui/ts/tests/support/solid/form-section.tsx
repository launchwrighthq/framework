/** @jsxImportSource solid-js */
// The FormSection cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { FormSection } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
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
