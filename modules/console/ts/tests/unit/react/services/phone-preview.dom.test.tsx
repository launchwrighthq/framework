import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, PhonePreview } from '../../../../src/react/index.mts';
import { fakeApi, meOf, WithConsole } from '../../../support/dom.tsx';

afterEach(cleanup);

function inConsole(node: ReactNode) {
  return render(
    <WithConsole me={meOf([])} client={fakeApi([]).client} history={createMemoryHistory('/')}>
      {node}
    </WithConsole>,
  );
}

describe('PhonePreview', () => {
  it('asks for a title and a body while both are empty', () => {
    inConsole(<PhonePreview title=" " body="" />);
    expect(within(screen.getByRole('figure', { name: 'Preview' })).getByText('Type a title and a body.')).toBeTruthy();
  });

  it('draws the sender, the picture, the text and the buttons of the message', () => {
    inConsole(<PhonePreview sender="Example bot" title="Season two" body={'New episodes.\nWatch now.'} image="/art/cover.png" buttons={['Open', 'Later']} />);
    const phone = screen.getByRole('figure', { name: 'Preview' });
    expect(within(phone).getByText('Example bot')).toBeTruthy();
    expect(phone.querySelector('img')?.getAttribute('src')).toBe('/art/cover.png');
    expect(phone.querySelector('.lw-console-phone-body')?.textContent).toBe('New episodes.\nWatch now.');
    expect([...phone.querySelectorAll('.lw-console-phone-button')].map((b) => b.textContent)).toEqual(['Open', 'Later']);
  });
});
