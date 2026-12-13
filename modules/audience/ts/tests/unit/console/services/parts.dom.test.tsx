/** @jsxImportSource react */
// The loading states of the Audience cards in jsdom: the kit placeholder of each shape before the
// first answer, in the structure and the fixed sizes of the loaded card, the old figures dimmed
// under the progress bar during a refetch, and the error with Retry in place of the body after a
// failed read.
import { clearPollCache, ConsoleApp, createConsoleClient, createMemoryHistory, type Me } from '@launchwrighthq/console/react';
import { createToastStore } from '@launchwrighthq/ui/react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AUDIENCE_PAGES } from '../../../../src/console/services/pages.mts';
import { TENANT } from '../../../support/answers.mts';
import { listHeight } from '../../../../src/console/services/parts.tsx';
import { DEFAULT_ANSWERS } from '../../../support/console-app.tsx';

beforeAll(async () => {
  await import('../../../../src/console/services/world-map.tsx');
});

/** The requests that the test holds, each with the function that sends its answer. */
let held: Array<{ url: URL; release: (status?: number) => void }> = [];

afterEach(() => {
  cleanup();
  clearPollCache();
  held = [];
});

const ME: Me = {
  actor: { userId: 'u-1', tenantId: TENANT, via: 'session', impersonatorId: null },
  permissions: ['console.enter', 'audience.read'],
  tenant: { id: TENANT },
  environment: 'production',
  version: '1.0.0',
  release: 'r1',
  modules: ['console', 'auth', 'analytics', 'audience'],
};

/** The ranges of the page answer at once, so the cards mount and the held card reads stay pending. */
const OPTIONS = { ranges: ['today', 'yesterday', '7d', '30d', 'all'], defaultRange: '30d' };

function answerOf(url: URL, status: number): Response {
  if (status !== 200) return Response.json({ error: { code: 'audience.read.failed', message: 'The store did not answer' } }, { status });
  const answer = DEFAULT_ANSWERS[url.pathname.replace(/^\/v1\/console/, '')];
  return Response.json(typeof answer === 'function' ? (answer as (u: URL) => unknown)(url) : answer);
}

/** The Audience page with `modules` on besides those of ME. A card request that `hold` names waits until the test releases it. */
function mountHeld(hold: (url: URL) => boolean, modules: readonly string[] = []): void {
  const me: Me = { ...ME, modules: [...ME.modules, ...modules] };
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input), 'http://console.test');
    const path = url.pathname.replace(/^\/v1\/console/, '');
    if (path === '/me') return Response.json(me);
    if (path.startsWith('/preferences/')) return Response.json({ key: decodeURIComponent(path.slice('/preferences/'.length)), value: null });
    if (path === '/audience/options') return Response.json(OPTIONS);
    if (!hold(url)) return answerOf(url, 200);
    return new Promise((resolve) => held.push({ url, release: (status = 200) => resolve(answerOf(url, status)) }));
  };
  const toasts = createToastStore({ setTimer: () => undefined, clearTimer: () => undefined });
  render(<ConsoleApp pages={AUDIENCE_PAGES} client={createConsoleClient({ fetch })} toasts={toasts} history={createMemoryHistory('/audience')} staleBundle={false} />);
}

const audienceRead = (url: URL): boolean => url.pathname.startsWith('/v1/console/audience/');

/** The cards whose placeholder the shape test compares, with the part of each card it reads. */
const CARDS: ReadonlyArray<{ name: string; part?: string }> = [
  { name: 'Geo' },
  { name: 'Users by search engine' },
  { name: 'Devices' },
  { name: 'Notifications' },
  // The placeholder draws one language column, which takes the height of each loaded column.
  { name: 'Languages', part: '.lw-audience-column' },
];

/** The fixed sizes and the row counts of a card that jsdom can tell, the same for a placeholder and a loaded card. */
function cardShape({ name, part }: { name: string; part?: string }) {
  // The console shell holds a Notifications region too, so the query stays in the page.
  const card = within(document.querySelector('.lw-audience') as HTMLElement).getByRole('region', { name });
  const root = part === undefined ? card : (card.querySelector(part) as HTMLElement);
  const lists = [...root.querySelectorAll('.lw-list-skeleton, .lw-console-bar-list')];
  return {
    name,
    rows: lists.map((l) => l.querySelectorAll(':scope > .lw-list-skeleton__row, :scope > li').length),
    boxes: [...root.querySelectorAll<HTMLElement>('.lw-audience-list')].map((b) => b.style.minHeight),
    plots: [...root.querySelectorAll<HTMLElement>('.lw-chart-skeleton__plot, .lw-console-chart-plot')].map((p) => p.style.height),
    maps: [...root.querySelectorAll('.lw-map-skeleton svg, .lw-audience-map svg')].map((m) => m.getAttribute('viewBox')),
    lines: root.querySelectorAll('.lw-audience-overline, .lw-audience-subhead, .lw-audience-note').length,
  };
}
const weekRead = (url: URL): boolean => url.searchParams.get('by') === 'channel' && url.searchParams.get('range') === '7d';

describe('ReadState', () => {
  it('draws the kit placeholder of each shape before the first answer, and no Loading text', async () => {
    mountHeld(audienceRead);
    const geo = await screen.findByRole('region', { name: 'Geo' });
    await waitFor(() => expect(geo.querySelector('.lw-map-skeleton path.lw-map-skeleton__land')).not.toBeNull());
    // The Geo list shows its top 8 countries and the Others row.
    expect(geo.querySelectorAll('.lw-list-skeleton__row')).toHaveLength(9);
    const engines = screen.getByRole('region', { name: 'Users by search engine' });
    // The top 5 engines and the Others row.
    expect(engines.querySelectorAll('.lw-list-skeleton__row')).toHaveLength(6);
    expect((engines.querySelector('.lw-chart-skeleton--bars .lw-chart-skeleton__plot') as HTMLElement).style.height).toBe('160px');
    expect(within(engines).getByLabelText('Users by search engine range')).toBeTruthy();
    const keywords = screen.getByRole('region', { name: 'SEO keywords' });
    // The search console grids page 10 rows.
    expect(keywords.querySelectorAll('tbody.lw-table-skeleton > tr')).toHaveLength(10);
    const page = document.querySelector('.lw-audience') as HTMLElement;
    expect(page.textContent).not.toContain('Loading');
    expect(page.querySelector('.lw-spinner, .lw-audience-loading')).toBeNull();
  });

  it('draws each placeholder in the structure and the fixed sizes of the loaded card', async () => {
    mountHeld(audienceRead, ['notify', 'telegram']);
    const geo = await screen.findByRole('region', { name: 'Geo' });
    await waitFor(() => expect(geo.querySelector('.lw-map-skeleton path')).not.toBeNull());
    const before = CARDS.map(cardShape);
    await act(async () => {
      for (const h of held) h.release();
    });
    // A read that left after the first release waits too, so each pass releases every held read.
    await waitFor(() => {
      for (const h of held) h.release();
      expect(document.querySelector('.lw-list-skeleton, .lw-chart-skeleton, .lw-map-skeleton')).toBeNull();
    });
    expect(CARDS.map(cardShape)).toEqual(before);
  });

  it('keeps a loaded bar list box at the height of its row limit and the Others row', async () => {
    mountHeld(() => false);
    const card = await screen.findByRole('region', { name: 'Users by search engine' });
    await within(card).findByRole('list', { name: 'Users by search engine' });
    // The top 5 engines and the Others row at the 45 px pitch of the kit list, less the last gap.
    expect(listHeight(6)).toBe(258);
    expect((card.querySelector('.lw-audience-list') as HTMLElement).style.minHeight).toBe('258px');
  });

  it('keeps the old figures dimmed under the progress bar after a range change', async () => {
    mountHeld(weekRead);
    const card = await screen.findByRole('region', { name: 'Users by channel' });
    const list = await within(card).findByRole('list', { name: 'Users by channel' });
    fireEvent.change(within(card).getByLabelText('Users by channel range'), { target: { value: '7d' } });
    await waitFor(() => expect(card.getAttribute('aria-busy')).toBe('true'));
    expect(card.className.split(' ')).toContain('lw-card--refreshing');
    expect(card.querySelector(':scope > .lw-card__progress')).not.toBeNull();
    expect(card.contains(list)).toBe(true);
    expect(card.querySelector('.lw-list-skeleton')).toBeNull();
    await act(async () => held.find((h) => weekRead(h.url))?.release());
    await waitFor(() => expect(card.querySelector('.lw-card__progress')).toBeNull());
    expect(card.getAttribute('aria-busy')).toBeNull();
  });

  it('replaces the body with the error and Retry when a refetch fails', async () => {
    mountHeld(weekRead);
    const card = await screen.findByRole('region', { name: 'Users by channel' });
    await within(card).findByRole('list', { name: 'Users by channel' });
    fireEvent.change(within(card).getByLabelText('Users by channel range'), { target: { value: '7d' } });
    await waitFor(() => expect(held.some((h) => weekRead(h.url))).toBe(true));
    await act(async () => held.find((h) => weekRead(h.url))?.release(500));
    const alert = await within(card).findByRole('alert');
    expect(alert.textContent).toContain('The store did not answer');
    expect(within(alert).getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(within(card).queryByRole('list', { name: 'Users by channel' })).toBeNull();
  });
});
