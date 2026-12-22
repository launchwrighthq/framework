/** @jsxImportSource solid-js */
// The cases of the client controls. The other kit has the same names.
import { createSignal, type JSX } from 'solid-js';
import { Chip, ChoiceTile, ChoiceTileRow, OptionRow, OptionRows, PickerField, Slider, ToggleGroup } from '../../../src/solid/index.mts';

const ignore = (): void => undefined;

function Languages(): JSX.Element {
  const [picked, pick] = createSignal('en');
  const [presses, setPresses] = createSignal(0);
  const choose = (next: string): void => {
    pick(next);
    setPresses(presses() + 1);
  };
  return (
    <>
      <OptionRows label="Language" kind="choice">
        <OptionRow label="English" selected={picked() === 'en'} onPick={() => choose('en')} />
        <OptionRow label="Deutsch" selected={picked() === 'de'} onPick={() => choose('de')} />
      </OptionRows>
      <output>{presses()}</output>
    </>
  );
}

function Volume(): JSX.Element {
  const [value, setValue] = createSignal(25);
  return <Slider id="volume" label="Volume" value={value()} onChange={setValue} format={(next) => `${next} %`} minLabel="Quiet" maxLabel="Loud" />;
}

function City(): JSX.Element {
  const [open, setOpen] = createSignal(false);
  return <PickerField id="city" label="City" value="Lisbon" icon={<b />} hint="Your pickup point" open={open()} onOpen={() => setOpen(true)} />;
}

export const cases: Record<string, () => JSX.Element> = {
  chips: () => (
    <>
      <Chip id="on" label="Vegetarian" selected onClick={ignore} icon={<b />} end="12" />
      <Chip id="off" label="Quick" selected={false} size="sm" onClick={ignore} />
      <Chip id="text" label="Read only" skin="spicy" />
      <Chip id="link" label="Recipes" href="/recipes" selected />
      <Chip id="dead" label="Archive" href="/archive" disabled />
    </>
  ),
  tiles: () => (
    <ChoiceTileRow label="Source" columns={3}>
      <ChoiceTile icon={<b />} label="Camera" selected onClick={ignore} />
      <ChoiceTile icon={<b />} label="File" size="sm">
        <input type="file" id="file" />
      </ChoiceTile>
    </ChoiceTileRow>
  ),
  languages: () => <Languages />,
  settings: () => (
    <OptionRows label="Settings">
      <OptionRow id="open" kind="open" label="Language" value="English" lead={<b />} />
      <OptionRow id="action" kind="action" label="Sign out" danger disabled />
      <OptionRow id="fact" kind="text" label="Version" value="2" />
      <OptionRow id="link" kind="open" label="Help" href="/help" />
      <OptionRow id="control" label="Sound" control={<i />} onPick={ignore} />
    </OptionRows>
  ),
  slider: () => <Volume />,
  pickerField: () => <City />,
  pickerZero: () => <PickerField id="guests" label="Guests" value={0} placeholder="Pick" onOpen={ignore} />,
  pickerEmpty: () => <PickerField id="city" label="City" value="" placeholder="Pick a city" error="Pick a city first." onOpen={ignore} />,
  segmented: () => <ToggleGroup label="View" look="segmented" fullWidth items={[{ value: 'list', label: 'List' }, { value: 'map', label: 'Map' }]} value="map" onChange={ignore} />,
};
