import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { checkJson, createMemoryHistory, JsonEditor, type TypedField, TypedFields } from '../../../../src/react/index.mts';
import { fakeApi, meOf, WithConsole } from '../../../support/dom.tsx';

afterEach(cleanup);

const LIMITS = z.object({ perDay: z.number().int().positive() });

function inConsole(node: ReactNode) {
  return render(
    <WithConsole me={meOf([])} client={fakeApi([]).client} history={createMemoryHistory('/')}>
      {node}
    </WithConsole>,
  );
}

function Limits({ first }: { first: string }) {
  const [text, setText] = useState(first);
  return (
    <>
      <JsonEditor label="Limits" value={text} onChange={setText} schema={LIMITS} />
      <pre data-testid="text">{text}</pre>
    </>
  );
}

describe('checkJson', () => {
  it('parses the text and checks the schema with the path of the first problem', () => {
    expect(checkJson('{"perDay": 5}', LIMITS)).toEqual({ ok: true, value: { perDay: 5 } });
    const bad = checkJson('{"perDay": -1}', LIMITS);
    expect(bad.ok ? '' : bad.message.startsWith('perDay: ')).toBe(true);
    expect(checkJson('{perDay', LIMITS).ok).toBe(false);
  });
});

describe('JsonEditor', () => {
  it('shows the schema error under the box and marks it invalid', () => {
    inConsole(<Limits first={'{"perDay": 0}'} />);
    expect(screen.getByLabelText('Limits').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toMatch(/^This is not valid: perDay: /);
  });

  it('formats valid JSON with the Format button', () => {
    inConsole(<Limits first={'{"perDay":5}'} />);
    fireEvent.click(screen.getByRole('button', { name: 'Format' }));
    expect(screen.getByTestId('text').textContent).toBe('{\n  "perDay": 5\n}');
  });
});

describe('TypedFields', () => {
  const FIELDS: TypedField[] = [
    { key: 'title', label: 'Title', kind: 'text', max: 20 },
    { key: 'amount', label: 'Amount', kind: 'number', min: 1 },
    { key: 'live', label: 'Live', kind: 'boolean' },
    { key: 'reward', label: 'Reward', kind: 'choice', options: [{ value: 'coins', label: 'Coins' }, { value: 'days', label: 'Days' }] },
  ];

  function Offer() {
    const [value, setValue] = useState<Record<string, unknown>>({ title: 'Spring', amount: 10, live: false, reward: 'coins' });
    return (
      <>
        <TypedFields fields={FIELDS} value={value} onChange={setValue} />
        <pre data-testid="value">{JSON.stringify(value)}</pre>
      </>
    );
  }

  it('gives each field of the shape its own control and keeps the types', () => {
    inConsole(<Offer />);
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Live' }));
    fireEvent.click(screen.getByRole('button', { name: 'Days' }));
    expect(JSON.parse(screen.getByTestId('value').textContent ?? '')).toEqual({ title: 'Spring', amount: 25, live: true, reward: 'days' });
    expect(document.querySelector('.lw-console-field-count')?.textContent).toBe('6 / 20');
  });
});
