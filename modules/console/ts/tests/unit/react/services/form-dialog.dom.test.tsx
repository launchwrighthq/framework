import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createMemoryHistory, FormDialog, FormSheet, useZodForm } from '../../../../src/react/index.mts';
import { fakeApi, meOf, WithConsole } from '../../../support/dom.tsx';

afterEach(cleanup);

const DOMAIN = z.object({ host: z.string().min(3, 'Type a host name.') });

function AddDomain({ as, saved }: { as: 'dialog' | 'sheet'; saved: string[] }) {
  const [open, setOpen] = useState(true);
  const form = useZodForm(DOMAIN, { host: '' });
  const Overlay = as === 'dialog' ? FormDialog : FormSheet;
  return (
    <>
      <p>{open ? 'open' : 'closed'}</p>
      <Overlay
        open={open}
        onClose={() => setOpen(false)}
        title="Add domain"
        form={form}
        submitLabel="Add"
        onSubmit={(parsed) => {
          saved.push(parsed.host);
          setOpen(false);
        }}
      >
        <label>
          Host
          <input value={form.values.host} onChange={(e) => form.set('host', e.target.value)} />
        </label>
        {form.errors.host ? <p role="alert">{form.errors.host}</p> : null}
      </Overlay>
    </>
  );
}

function mount(as: 'dialog' | 'sheet', saved: string[]) {
  render(
    <WithConsole me={meOf([])} client={fakeApi([]).client} history={createMemoryHistory('/')}>
      <AddDomain as={as} saved={saved} />
    </WithConsole>,
  );
}

describe('FormDialog', () => {
  it('checks the form and submits the parsed values', async () => {
    const saved: string[] = [];
    mount('dialog', saved);
    const dialog = screen.getByRole('dialog', { name: 'Add domain' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe('Type a host name.');
    fireEvent.change(within(dialog).getByLabelText('Host'), { target: { value: 'shop.example.com' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(saved).toEqual(['shop.example.com']));
    expect(screen.getByText('closed')).toBeTruthy();
  });

  it('closes on Cancel and submits nothing', () => {
    const saved: string[] = [];
    mount('dialog', saved);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect([screen.getByText('closed').textContent, saved]).toEqual(['closed', []]);
  });
});

describe('FormSheet', () => {
  it('holds the form in a sheet with a close button', () => {
    mount('sheet', []);
    const sheet = screen.getByRole('dialog', { name: 'Add domain' });
    expect(sheet.getAttribute('data-side')).toBe('right');
    expect(within(sheet).getByRole('button', { name: 'Close' })).toBeTruthy();
  });
});
