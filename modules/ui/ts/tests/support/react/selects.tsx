/** @jsxImportSource react */
// The cases of the three selects and the toggle group. The other kit has the same names.
import { type ReactNode, useState } from 'react';
import { MultiSelect, SearchableSelect, Select, ToggleGroup } from '../../../src/react/index.mts';
import { calls, nextPeople, PERIODS, ROLES, searchPeople } from '../select-data.mts';

function SelectHarness(): ReactNode {
  const [value, setValue] = useState('');
  return (
    <form>
      <Select id="role" name="role" label="Role" anyLabel="Any role" options={ROLES} value={value} onChange={(event) => setValue(event.target.value)} />
      <output>{value}</output>
    </form>
  );
}

function ManyHarness({ search = false }: { search?: boolean }): ReactNode {
  const [value, setValue] = useState<string[]>([]);
  const source = search ? { options: [], search: searchPeople, onEndReached: nextPeople } : { options: ROLES };
  return (
    <>
      <SearchableSelect id="roles" label="Roles" multiple placeholder="Any role" value={value} onChange={setValue} {...source} />
      <output>{value.join(',')}</output>
    </>
  );
}

function MultiHarness(): ReactNode {
  const [value, setValue] = useState(['viewer']);
  return (
    <>
      <MultiSelect id="roles" label="Roles" options={ROLES} value={value} onChange={setValue} />
      <output>{value.join(',')}</output>
    </>
  );
}

const noop = (): void => undefined;

function LateHarness(): ReactNode {
  const [options, setOptions] = useState<typeof ROLES>([]);
  return (
    <>
      <Select id="role" label="Role" options={options} value="editor" onChange={noop} />
      <button type="button" onClick={() => setOptions(ROLES)}>
        Load
      </button>
    </>
  );
}

export const cases: Record<string, () => ReactNode> = {
  select: () => <SelectHarness />,
  late: () => <LateHarness />,
  plainSelect: () => <Select label="Role" multiple options={ROLES} />,
  chips: () => <SearchableSelect id="roles" label="Roles" multiple maxChips={2} options={ROLES} value={['owner', 'editor', 'viewer']} onChange={noop} />,
  many: () => <ManyHarness />,
  search: () => <ManyHarness search />,
  multi: () => <MultiHarness />,
  toggle: () => <ToggleGroup label="Period" look="field" items={PERIODS} value="week" onChange={(value) => calls.push(value)} />,
  icons: () => <ToggleGroup label="Chart" look="compact" items={[{ value: 'line', label: 'Line chart', icon: <svg /> }]} value="line" onChange={noop} />,
};
