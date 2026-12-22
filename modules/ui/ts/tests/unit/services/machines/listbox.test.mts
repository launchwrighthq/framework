import { describe, expect, it } from 'vitest';
import { ListboxMachine } from '../../../../src/services/machines/listbox.mts';

const ROWS = ['Alpha', 'Beta', 'Bravo', 'Beta two', 'Charlie'].map((label) => ({ value: label, label, disabled: label === 'Alpha' }));

function setup(value = '') {
  const at = { value, now: 0 };
  const m = new ListboxMachine(
    () => ({ rows: ROWS, read: () => at.value, pick: (next) => (at.value = next) }),
    () => at.now,
  );
  const row = (): string | undefined => ROWS[m.state().active]?.label;
  return { at, m, row };
}

describe('ListboxMachine', () => {
  it('opens on the chosen row, or on the first enabled row', () => {
    const chosen = setup('Charlie');
    chosen.m.press({ key: 'Enter' });
    const empty = setup();
    empty.m.press({ key: 'ArrowUp' });
    expect([chosen.row(), empty.row()]).toEqual(['Charlie', 'Beta']);
  });

  it('goes from match to match with one letter, and joins letters into a word', () => {
    const { m, row, at } = setup();
    m.openList();
    const seen: Array<string | undefined> = [];
    for (const key of ['b', 'b', 'b']) {
      m.press({ key });
      seen.push(row());
    }
    at.now = 5000;
    for (const key of ['b', 'e', 't', 'a', ' ', 't']) m.press({ key });
    expect([seen, row(), m.state().open]).toEqual([['Bravo', 'Beta two', 'Beta'], 'Beta two', true]);
  });

  it('picks with Tab and leaves the key to the browser, and keeps the value on Escape', () => {
    const { m, at } = setup();
    m.openList();
    expect([m.press({ key: 'Tab' }), at.value]).toEqual(['ignored', 'Beta']);
    m.openList();
    m.press({ key: 'End' });
    expect([m.press({ key: 'Escape' }), at.value, m.state().open]).toEqual(['consumed', 'Beta', false]);
  });

  it('leaves a key with Control or Meta alone', () => {
    const { m, at } = setup();
    expect([m.press({ key: 'c', ctrlKey: true }), m.press({ key: 'c', metaKey: true }), at.value]).toEqual(['ignored', 'ignored', '']);
  });
});
