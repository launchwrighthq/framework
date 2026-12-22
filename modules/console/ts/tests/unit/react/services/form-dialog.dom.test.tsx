import { Sheet, SheetActions } from '@launchwrighthq/ui/react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createMemoryHistory, FormDialog, FormSheet, SheetForm, SheetStep, useZodForm } from '../../../../src/react/index.mts';
import { fakeApi, meOf, WithConsole } from '../../../support/dom.tsx';

afterEach(cleanup);

const TAKEN = 'This domain is in the list.';
const DOMAIN = z.object({ host: z.string().min(3, 'Type a host name.') });

interface OverlayCase {
  closeGuard?: boolean;
  error?: string | null;
  size?: '3xl';
}

function AddDomain({ as, saved, ...rest }: { as: 'dialog' | 'sheet'; saved: string[] } & OverlayCase) {
  const [open, setOpen] = useState(true);
  const form = useZodForm(DOMAIN, { host: '' });
  const Overlay = as === 'dialog' ? FormDialog : FormSheet;
  return (
    <>
      <p>{open ? 'open' : 'closed'}</p>
      <button type="button" onClick={() => setOpen(true)}>
        open again
      </button>
      <Overlay
        open={open}
        onClose={() => setOpen(false)}
        title="Add domain"
        form={form}
        submitLabel="Add"
        {...rest}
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

/** Mounts the open overlay. `show` renders it again with other props, such as the refusal of a write. */
function mount(as: 'dialog' | 'sheet', saved: string[], rest: OverlayCase = {}): { show(next: OverlayCase): void } {
  const client = fakeApi([]).client;
  const history = createMemoryHistory('/');
  const page = (props: OverlayCase) => (
    <WithConsole me={meOf([])} client={client} history={history}>
      <AddDomain as={as} saved={saved} {...props} />
    </WithConsole>
  );
  const { rerender } = render(page(rest));
  return { show: (next) => rerender(page({ ...rest, ...next })) };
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
    mount('dialog', [], { closeGuard: false });
    typeHost();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect([screen.getByText('closed').textContent, screen.queryByRole('alertdialog')]).toEqual(['closed', null]);
  });
});

describe('the refusal of an overlay form', () => {
  it.each(['dialog', 'sheet'] as const)('shows once above the fields of a %s and keeps the input', (as) => {
    mount(as, []).show({ error: TAKEN });
    typeHost();
    const alert = screen.getByRole('alert');
    const field = screen.getByLabelText<HTMLInputElement>('Host');
    expect([alert.textContent, field.value]).toEqual([TAKEN, 'shop.example.com']);
    expect(alert.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('shows nothing for a null error', () => {
    mount('sheet', [], { error: null });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each(['dialog', 'sheet'] as const)('is gone when the %s opens again, and a new one shows', (as) => {
    const view = mount(as, []);
    view.show({ error: TAKEN });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'open again' }));
    expect(screen.queryByRole('alert')).toBeNull();
    view.show({ error: null });
    view.show({ error: TAKEN });
    expect(screen.getByRole('alert').textContent).toBe(TAKEN);
  });

  it.each(['dialog', 'sheet'] as const)('goes when a submit of the %s fails the field check', (as) => {
    const view = mount(as, []);
    view.show({ error: TAKEN });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(['Type a host name.']);
  });
});

describe('FormSheet', () => {
  it('opens in the size xl, or in the size of the page', () => {
    mount('sheet', []);
    expect(screen.getByRole('dialog').className).toContain('lw-sheet--xl');
    cleanup();
    mount('sheet', [], { size: '3xl' });
    expect(screen.getByRole('dialog').className).toContain('lw-sheet--3xl');
  });

  it('opens with the focus in the first field', () => {
    mount('sheet', []);
    expect(document.activeElement).toBe(screen.getByLabelText('Host'));
  });

  it('holds Cancel and the submit button in the bottom row of the sheet', () => {
    mount('sheet', []);
    const row = screen.getByRole('dialog').querySelector('.lw-sheet__actions') as HTMLElement;
    expect(within(row).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Add']);
  });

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

/** A flow of three steps in one sheet: a form, a list with one button, and a text with no control. */
function Flow() {
  const [step, setStep] = useState(0);
  const [ticks, setTicks] = useState(0);
  const form = useZodForm(DOMAIN, { host: 'shop.example.com' });
  return (
    <>
      <button type="button" onClick={() => setTicks((n) => n + 1)}>{`tick ${ticks}`}</button>
      <button type="button" onClick={() => setStep(2)}>
        finish
      </button>
      <Sheet open onClose={() => undefined} title="Add domain">
        <SheetStep step={step}>
          {step === 0 ? (
            <SheetForm form={form} submitLabel="Next" onSubmit={() => setStep(1)}>
              <input aria-label="Host" value={form.values.host} onChange={(e) => form.set('host', e.target.value)} />
            </SheetForm>
          ) : step === 1 ? (
            <>
              <button type="button">Copy the record</button>
              <SheetActions>
                <button type="button">Check</button>
              </SheetActions>
            </>
          ) : (
            <p>The domain is live.</p>
          )}
        </SheetStep>
      </Sheet>
    </>
  );
}

function mountFlow(): HTMLElement {
  render(
    <WithConsole me={meOf([])} client={fakeApi([]).client} history={createMemoryHistory('/')}>
      <Flow />
    </WithConsole>,
  );
  return screen.getByRole('dialog', { name: 'Add domain' });
}

describe('SheetStep', () => {
  it('keeps the sheet open and moves the focus to the first control of the new step', async () => {
    const sheet = mountFlow();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Next' }));
    const first = await within(sheet).findByRole('button', { name: 'Copy the record' });
    expect(document.activeElement).toBe(first);
    expect(screen.getByRole('dialog', { name: 'Add domain' })).toBe(sheet);
  });

  it('moves the focus to the sheet for a step with no control', () => {
    const sheet = mountFlow();
    fireEvent.click(screen.getByRole('button', { name: 'finish' }));
    expect(document.activeElement).toBe(sheet);
  });

  it('leaves the focus alone on a render with the same step', () => {
    const sheet = mountFlow();
    const cancel = within(sheet).getByRole('button', { name: 'Cancel' });
    cancel.focus();
    fireEvent.click(screen.getByRole('button', { name: 'tick 0' }));
    expect(screen.getByRole('button', { name: 'tick 1' })).toBeTruthy();
    expect(document.activeElement).toBe(cancel);
  });
});
