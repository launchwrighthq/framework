import { afterEach, describe, expect, it } from 'vitest';
import { AnswerControl } from '../../../../../src/app/services/answers/AnswerControl.tsx';
import { button, click, field, mount, text, typeInto, unmountAll } from '../../../../support/app-dom.tsx';

afterEach(() => unmountAll());

function recorder(): { sent: Array<[string | number, string | undefined]>; onSend(value: string | number, note: string | undefined): Promise<void> } {
  const sent: Array<[string | number, string | undefined]> = [];
  return {
    sent,
    onSend: async (value, note) => {
      sent.push([value, note]);
    },
  };
}

describe('AnswerControl', () => {
  it('keeps Send off until the person chooses', async () => {
    const r = recorder();
    const host = await mount(<AnswerControl kind="label" options={[{ value: 'good', label: 'good' }, { value: 'redo', label: 'redo' }]} onSend={r.onSend} />);
    expect(button(host, 'Send').disabled).toBe(true);
    await click(host.querySelector('input[value="redo"]')!);
    expect(button(host, 'Send').disabled).toBe(false);
  });

  it('sends a rating as a number with the trimmed note', async () => {
    const r = recorder();
    const host = await mount(<AnswerControl kind="rating" options={[]} onSend={r.onSend} />);
    await click(button(host, '4'));
    await typeInto(field(host, 'Note (optional)'), '  clear but long  ');
    await click(button(host, 'Send'));
    expect(r.sent).toEqual([[4, 'clear but long']]);
    expect(text(host)).toContain('Saved.');
  });

  it('names both sides in the pair buttons', async () => {
    const r = recorder();
    const host = await mount(<AnswerControl kind="pair" options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} onSend={r.onSend} />);
    expect([...host.querySelectorAll('[aria-label="Which is better"] button')].map(text)).toEqual(['A is better', 'Same', 'B is better']);
    await click(button(host, 'Same'));
    await click(button(host, 'Send'));
    expect(r.sent).toEqual([['tie', undefined]]);
  });

  it('shows the error of a refused answer', async () => {
    const host = await mount(
      <AnswerControl
        kind="choice"
        options={[{ value: 'a', label: 'a' }]}
        onSend={async () => {
          throw new Error('POST failed with HTTP 400: value is not a variant');
        }}
      />,
    );
    await click(host.querySelector('input[value="a"]')!);
    await click(button(host, 'Send'));
    expect(text(host.querySelector('[role="alert"]')!)).toBe('POST failed with HTTP 400: value is not a variant');
  });
});
