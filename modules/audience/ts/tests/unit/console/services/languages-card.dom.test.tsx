/** @jsxImportSource react */
// The Languages card in jsdom: the Interface column and a product column with "Chosen by", the
// top 4 with Others, and "View all".
import { clearPollCache } from '@launchwrighthq/console/react';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { LANGUAGES } from '../../../support/answers.mts';
import { mountAudience } from '../../../support/console-app.tsx';

beforeAll(async () => {
  await import('../../../../src/console/services/world-map.tsx');
});

afterEach(() => {
  cleanup();
  clearPollCache();
});

describe('LanguagesCard', () => {
  it('shows a column per answer column with its chosen-by line', async () => {
    mountAudience();
    const card = await screen.findByRole('region', { name: 'Languages' });
    const columns = await within(card).findAllByRole('heading', { level: 3 });
    expect(columns.map((h) => h.textContent)).toEqual(LANGUAGES.columns.map((c) => c.label));
    expect(within(card).getByText('Chosen by 30 · 30.0%')).toBeTruthy();
    const iface = within(card).getByRole('list', { name: 'Interface languages' });
    expect(iface.children[0]?.textContent).toBe('English (United States)50 · 50.0%');
  });

  it('opens every row with View all', async () => {
    mountAudience();
    const card = await screen.findByRole('region', { name: 'Languages' });
    const iface = await within(card).findByRole('list', { name: 'Interface languages' });
    // Six values: four rows and an Others row of two.
    expect(iface.children).toHaveLength(5);
    fireEvent.click(within(card).getByRole('button', { name: 'View all' }));
    expect(within(card).getByRole('list', { name: 'Interface languages' }).children).toHaveLength(6);
  });
});
