import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createMemoryHistory, FormDialog, FormSheet, useZodForm } from '../../../../src/react/index.mts';
import { fakeApi, meOf, WithConsole } from '../../../support/dom.tsx';

afterEach(cleanup);

const DOMAIN = z.object({ host: z.string().min(3, 'Type a host name.') });

function AddDomain({ as, saved, closeGuard }: { as: 'dialog' | 'sheet'; saved: string[]; closeGuard?: boolean }) {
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
        {...(closeGuard === undefined ? {} : { closeGuard })}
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

function mount(as: 'dialog' | 'sheet', saved: string[], closeGuard?: boolean) {
  render(
    <WithConsole me={meOf([])} client={fakeApi([]).client} history={createMemoryHistory('/')}>
      <AddDomain as={as} saved={saved} {...(closeGuard === undefined ? {} : { closeGuard })} />
    </WithConsole>,
  );
}

/** Types a host, so the form is dirty. */
function typeHost(): void {
  fireEvent.change(within(screen.getByRole('dialog', { name: 'Add domain' })).getByLabelText('Host'), { target: { value: 'shop.example.com' } });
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

  it('asks before Cancel closes a dirty form and stays open on a refusal', async () => {
    mount('dialog', []);
    typeHost();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const question = await screen.findByRole('alertdialog', { name: 'Unsaved changes' });
    fireEvent.click(within(question).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByText('open')).toBeTruthy();
  });

  it('closes a dirty form after the operator confirms the question', async () => {
    mount('dialog', []);
    typeHost();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave' }));
    expect(await screen.findByText('closed')).toBeTruthy();
  });

  it('closes a dirty form at once when closeGuard is false', () => {
    mount('dialog', [], false);
    typeHost();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect([screen.getByText('closed').textContent, screen.queryByRole('alertdialog')]).toEqual(['closed', null]);
  });
});

describe('FormSheet', () => {
  it('holds the form in a sheet with a close button', () => {
    mount('sheet', []);
    const sheet = screen.getByRole('dialog', { name: 'Add domain' });
    expect(sheet.getAttribute('data-side')).toBe('right');
    expect(within(sheet).getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('asks before the close button closes a dirty form', async () => {
    mount('sheet', []);
    typeHost();
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Add domain' })).getByRole('button', { name: 'Close' }));
    expect((await screen.findByRole('alertdialog')).textContent).toContain('You have unsaved changes. Leave this page?');
    expect(screen.getByText('open')).toBeTruthy();
  });
});
