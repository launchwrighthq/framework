/** @jsxImportSource solid-js */
// The cases of the three selects and the toggle group. The other kit has the same names.
import { createSignal, type JSX } from 'solid-js';
import { MultiSelect, SearchableSelect, Select, ToggleGroup } from '../../../src/solid/index.mts';
import { calls, nextPeople, PERIODS, ROLES, searchPeople } from '../select-data.mts';

function SelectHarness(): JSX.Element {
  const [value, setValue] = createSignal('');
  return (
    <form>
      <Select id="role" name="role" label="Role" anyLabel="Any role" options={ROLES} value={value()} onChange={(event) => setValue(event.currentTarget.value)} />
      <output>{value()}</output>
    </form>
  );
}

function ManyHarness(props: { search?: boolean }): JSX.Element {
  const [value, setValue] = createSignal<string[]>([]);
  const source = props.search ? { options: [], search: searchPeople, onEndReached: nextPeople } : { options: ROLES };
  return (
    <>
      <SearchableSelect id="roles" label="Roles" multiple placeholder="Any role" value={value()} onChange={setValue} {...source} />
      <output>{value().join(',')}</output>
    </>
  );
}

function MultiHarness(): JSX.Element {
  const [value, setValue] = createSignal(['viewer']);
  return (
    <>
      <MultiSelect id="roles" label="Roles" options={ROLES} value={value()} onChange={setValue} />
      <output>{value().join(',')}</output>
    </>
  );
}

const noop = (): void => undefined;

function LateHarness(): JSX.Element {
  const [options, setOptions] = createSignal<typeof ROLES>([]);
  return (
    <>
      <Select id="role" label="Role" options={options()} value="editor" onChange={noop} />
      <button type="button" onClick={() => setOptions(ROLES)}>
        Load
      </button>
    </>
  );
}

export const cases: Record<string, () => JSX.Element> = {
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
