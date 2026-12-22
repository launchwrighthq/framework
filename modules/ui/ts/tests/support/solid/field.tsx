/** @jsxImportSource solid-js */
// The Field cases. The other kit has the same names.
import { createSignal, type JSX } from 'solid-js';
import { Field } from '../../../src/solid/index.mts';

function ErrorHarness(): JSX.Element {
  const [text, setText] = createSignal('');
  return (
    <Field id="city" label="City" hint="Where you live." reserveLine error={text().length > 2 ? 'Too long' : undefined}>
      {(control) => <input {...control} value={text()} onInput={(event) => setText(event.currentTarget.value)} />}
    </Field>
  );
}

export const cases: Record<string, () => JSX.Element> = {
  full: () => (
    <Field id="subject" label="Subject" tip="The first line." tipLabel="About Subject" aside={<a href="#why">Why?</a>} count={{ length: 41, max: 40 }} hint="Short." error="Use 40 characters at most." wide>
      {(control) => <input {...control} />}
    </Field>
  ),
  countText: () => (
    <Field label="Subject" count={{ length: 12, max: 40, text: '12 of 40' }}>
      {(control) => <input {...control} />}
    </Field>
  ),
  labelHidden: () => (
    <Field id="search" label="Search" labelHidden>
      {(control) => <input {...control} />}
    </Field>
  ),
  reserved: () => (
    <Field id="city" label="City" reserveLine>
      {(control) => <input {...control} />}
    </Field>
  ),
  errorHarness: () => <ErrorHarness />,
};
