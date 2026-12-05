import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { type ConfirmRequest, ConfirmProvider, useConfirm } from '../../../../src/react/index.mts';

afterEach(cleanup);

const PHRASE = 'delete tenant acme';

/** One button that asks to confirm `request`, and the answer of the dialog as text. */
function Asker({ request }: { request: ConfirmRequest }): ReactNode {
  const confirm = useConfirm();
  const [answer, setAnswer] = useState('none');
  return (
    <>
      <button type="button" onClick={() => void confirm(request).then((ok) => setAnswer(String(ok)))}>
        Ask
      </button>
      <output data-testid="answer">{answer}</output>
    </>
  );
}

function ask(request: ConfirmRequest): void {
  render(
    <ConfirmProvider>
      <Asker request={request} />
    </ConfirmProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
}

describe('useConfirm', () => {
  it('keeps the confirm button off until the typed text equals the phrase', async () => {
    ask({ title: 'Delete the tenant', danger: true, confirmLabel: 'Delete', phrase: PHRASE });
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Delete' });
    const field = screen.getByLabelText(`Type ${PHRASE} to confirm`);
    expect(confirm.disabled).toBe(true);
    fireEvent.change(field, { target: { value: PHRASE.slice(0, -1) } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(field, { target: { value: PHRASE } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect((await screen.findByText('true')).dataset['testid']).toBe('answer');
  });

  it('labels the phrase field with the label of the request', () => {
    ask({ title: 'Delete the tenant', phrase: PHRASE, phraseLabel: 'Tenant name' });
    expect(screen.getByLabelText<HTMLInputElement>('Tenant name').value).toBe('');
  });

  it('shows no phrase field and an enabled button for a request with no phrase', () => {
    ask({ title: 'Archive the report', confirmLabel: 'Archive' });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Archive' }).disabled).toBe(false);
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
