import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ChipMultiPicker, ChipPicker, createMemoryHistory, FormField, FormLayout, FormSection, StickyFooter } from '../../../../src/react/index.mts';
import { fakeApi, meOf, WithConsole } from '../../../support/dom.tsx';

afterEach(cleanup);

/** The longest title a message takes, in characters. */
const TITLE_MAX = 12;

function inConsole(node: ReactNode) {
  return render(
    <WithConsole me={meOf([])} client={fakeApi([]).client} history={createMemoryHistory('/')}>
      {node}
    </WithConsole>,
  );
}

function TitleField() {
  const [title, setTitle] = useState('');
  return (
    <FormField label="Title" info="The first line of the message." hint="Short and plain." count={{ length: title.length, max: TITLE_MAX }}>
      {(control) => <input {...control} value={title} onChange={(e) => setTitle(e.target.value)} />}
    </FormField>
  );
}

describe('FormField', () => {
  it('labels its control and links the hint to it', () => {
    inConsole(<TitleField />);
    const input = screen.getByLabelText('Title');
    expect(document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Short and plain.');
    expect(screen.getByRole('button', { name: 'About Title' })).toBeTruthy();
  });

  it('counts the characters and marks a count over the limit', () => {
    inConsole(<TitleField />);
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Thirteen char' } });
    const count = document.querySelector('.lw-field__count');
    expect([count?.textContent, count?.getAttribute('data-over')]).toEqual([`13 / ${TITLE_MAX}`, 'true']);
  });

  it('shows the error in place of the hint and marks the control invalid', () => {
    inConsole(
      <FormField label="Amount" hint="1 to 100." error="Type a number.">
        {(control) => <input {...control} />}
      </FormField>,
    );
    const input = screen.getByLabelText('Amount');
    expect([input.getAttribute('aria-invalid'), screen.getByRole('alert').textContent, screen.queryByText('1 to 100.')]).toEqual(['true', 'Type a number.', null]);
  });
});

describe('ChipPicker', () => {
  it('presses the picked chip', () => {
    function Kind() {
      const [kind, setKind] = useState('chat');
      return <ChipPicker label="Kind" options={[{ value: 'chat', label: 'Chat' }, { value: 'push', label: 'Web push' }]} value={kind} onChange={setKind} />;
    }
    inConsole(<Kind />);
    fireEvent.click(screen.getByRole('button', { name: 'Web push' }));
    expect(screen.getByRole('button', { name: 'Web push' }).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('ChipMultiPicker', () => {
  it('turns chips on and off and keeps the option order', () => {
    const picks: string[][] = [];
    const options = ['en', 'de', 'fr'].map((value) => ({ value, label: value.toUpperCase() }));
    inConsole(<ChipMultiPicker label="Languages" options={options} value={['fr']} onChange={(next) => picks.push(next)} />);
    fireEvent.click(screen.getByRole('button', { name: 'EN' }));
    fireEvent.click(screen.getByRole('button', { name: 'FR' }));
    expect(picks).toEqual([['en', 'fr'], []]);
  });
});

describe('FormLayout', () => {
  it('draws the sections, the preview column and the sticky footer', () => {
    inConsole(
      <FormLayout aside={<p>preview</p>} footer={<button type="button">Publish</button>}>
        <FormSection title="Details" columns={2}>
          <TitleField />
        </FormSection>
      </FormLayout>,
    );
    const section = screen.getByRole('region', { name: 'Details' });
    expect(section.querySelector('.lw-form-section__body')?.getAttribute('data-columns')).toBe('2');
    expect([section.className, section.querySelector('h2')?.textContent]).toEqual(['lw-form-section lw-form-section--card lw-console-form-section', 'Details']);
    expect(screen.getByText('preview').closest('aside')).not.toBeNull();
    expect(within(document.querySelector('.lw-console-sticky-footer') as HTMLElement).getByRole('button', { name: 'Publish' })).toBeTruthy();
  });

  it('draws a footer alone with StickyFooter', () => {
    render(<StickyFooter>Save</StickyFooter>);
    expect(screen.getByText('Save').className).toBe('lw-console-sticky-footer');
  });
});
