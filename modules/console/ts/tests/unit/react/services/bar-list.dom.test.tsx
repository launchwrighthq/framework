// BarList in jsdom: value and share per row, the bar width of the share, the Others row that
// folds the rows past the top and opens them in place, and rows without a share.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BarList, type BarRow, shareLabel } from '../../../../src/react/index.mts';

afterEach(() => cleanup());

const ROWS: BarRow[] = [
  { key: 'google', label: 'Google', value: 50, share: 0.5 },
  { key: 'bing', label: 'Bing', value: 30, share: 0.3 },
  { key: 'yandex', label: 'Yandex', value: 12, share: 0.12 },
  { key: 'ecosia', label: 'Ecosia', value: 5, share: 0.05 },
  { key: 'qwant', label: 'Qwant', value: 3, share: 0.03 },
];

const texts = (list: HTMLElement): string[] => [...list.children].map((li) => li.textContent ?? '');

describe('BarList', () => {
  it('shows each row as value and share with a bar of the share', () => {
    render(<BarList label="Engines" rows={ROWS} />);
    const list = screen.getByRole('list', { name: 'Engines' });
    expect(texts(list)).toEqual(['Google50 · 50.0%', 'Bing30 · 30.0%', 'Yandex12 · 12.0%', 'Ecosia5 · 5.0%', 'Qwant3 · 3.0%']);
    expect((list.querySelector('.lw-console-bar-fill') as HTMLElement).style.width).toBe('50%');
  });

  it('folds the rows past the top into an Others row with their sum', () => {
    render(<BarList label="Engines" rows={ROWS} top={2} othersLabel="Other engines" />);
    const list = screen.getByRole('list', { name: 'Engines' });
    // Yandex, Ecosia and Qwant: 12 + 5 + 3 users and 20 % of the total.
    expect(texts(list)).toEqual(['Google50 · 50.0%', 'Bing30 · 30.0%', `+Other engines320 · ${shareLabel(0.2)}`]);
    expect(screen.getByRole('button', { name: /Other engines/ }).getAttribute('aria-expanded')).toBe('false');
  });

  it('opens the folded rows in place and closes them again', () => {
    render(<BarList label="Engines" rows={ROWS} top={2} />);
    const others = screen.getByRole('button', { name: /Others/ });
    fireEvent.click(others);
    expect(others.getAttribute('aria-expanded')).toBe('true');
    expect(texts(within(screen.getByRole('list', { name: 'Engines' })).getByRole('list', { name: 'Others' }))).toEqual(['Yandex12 · 12.0%', 'Ecosia5 · 5.0%', 'Qwant3 · 3.0%']);
    fireEvent.click(others);
    expect(screen.queryByRole('list', { name: 'Others' })).toBeNull();
  });

  it('keeps a single row past the top as a row of its own', () => {
    render(<BarList label="Engines" rows={ROWS} top={4} />);
    expect(texts(screen.getByRole('list', { name: 'Engines' }))).toHaveLength(ROWS.length);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows every row when expanded', () => {
    render(<BarList label="Engines" rows={ROWS} top={1} expanded />);
    expect(texts(screen.getByRole('list', { name: 'Engines' }))).toHaveLength(ROWS.length);
  });

  it('draws a row without a share as its value and a bar of the largest value', () => {
    render(<BarList label="Reach" rows={[{ key: 'a', label: 'A', value: 8, share: null }, { key: 'b', label: 'B', value: 2, share: null, trailing: <a href="/users?b">See who</a> }]} />);
    const list = screen.getByRole('list', { name: 'Reach' });
    expect(texts(list)).toEqual(['A8', 'B2See who']);
    expect([...list.querySelectorAll<HTMLElement>('.lw-console-bar-fill')].map((f) => f.style.width)).toEqual(['100%', '25%']);
  });

  it('says so when the list has no row', () => {
    render(<BarList label="Engines" rows={[]} emptyText="No engines yet." />);
    expect(screen.getByText('No engines yet.')).toBeTruthy();
  });
});

describe('BarList loading', () => {
  it('draws the kit list placeholder with one row per shown row and no empty text', () => {
    const { container } = render(<BarList label="Engines" rows={[]} top={5} loading />);
    expect(container.querySelector('.lw-list-skeleton')?.getAttribute('aria-busy')).toBe('true');
    expect(container.querySelectorAll('.lw-list-skeleton__row')).toHaveLength(5);
    expect(screen.queryByRole('list')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('draws the rows that loadingRows names, for a list with an Others row', () => {
    const { container } = render(<BarList label="Engines" rows={[]} top={5} loading loadingRows={6} />);
    expect(container.querySelectorAll('.lw-list-skeleton__row')).toHaveLength(6);
  });

  it('keeps the labels of known rows and draws their figures and bars as skeletons', () => {
    const { container } = render(<BarList label="Engines" rows={ROWS.slice(0, 2)} loading />);
    const list = screen.getByRole('list', { name: 'Engines' });
    expect(list.getAttribute('aria-busy')).toBe('true');
    expect(texts(list)).toEqual(['Google', 'Bing']);
    expect(container.querySelectorAll('.lw-console-bar-skeleton')).toHaveLength(2);
    expect(container.querySelector('.lw-console-bar-fill')).toBeNull();
  });
});

describe('BarList extras', () => {
  it('draws a detail after the label, an action after the figures and the tone colours', () => {
    const rows: BarRow[] = [{ key: 'google', label: 'Google', value: 50, share: 0.5, detail: <span>new</span>, action: <button type="button">Hide Google</button> }];
    render(<BarList label="Engines" rows={rows} tone={{ track: 'var(--lw-data-2)', bar: 'var(--lw-data-1)' }} />);
    const list = screen.getByRole('list', { name: 'Engines' });
    expect(list.querySelector('.lw-console-bar-label')?.textContent).toBe('Googlenew');
    expect(within(list).getByRole('button', { name: 'Hide Google' }).closest('.lw-console-bar-trailing')).not.toBeNull();
    expect(list.style.getPropertyValue('--lw-console-bar-fill')).toBe('var(--lw-data-1)');
    expect(list.style.getPropertyValue('--lw-console-bar-track')).toBe('var(--lw-data-2)');
  });
});
