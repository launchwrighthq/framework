/** @jsxImportSource react */
// The link page of the partner console in jsdom: the chips, the counters and the strip of
// `GET /links/:id/page`, the cards that read the Overview parts of the link over their own range,
// the landing section of a landing link only, the bot card of a bot link, and the way back to the grid.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { LinkPageView } from '../../../../src/http/link-page.mts';
import { type Answers, mountPartner } from '../../../support/console.tsx';
import { BOT_ID, BOT_PAGE, makeBot } from '../../../support/console/bot-pages.mts';
import { TAGS } from '../../../support/console/integration-pages.mts';
import { PAYMENT_KEYS, withoutKeys } from '../../../support/console/hidden-figures.mts';
import { ALL_LEAVES, LINK_OPTIONS, makeLink, makeOverview } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const LINK = makeLink();

function makePage(overrides: Partial<LinkPageView> = {}): LinkPageView {
  return {
    link: LINK,
    currency: 'USD',
    counters: { newUsers: 301, returningUsers: 88, earnedMinor: 110250 },
    strip: { landsOn: { label: 'Podcast', title: 'Night Shift', position: 90 }, registered: 301, day0: 150, nextDay: 75, returned: 60 },
    botId: null,
    ...overrides,
  };
}

const answers = (page: LinkPageView): Answers => ({
  'GET /links': { rows: [page.link], live: 1, max: 100, missingParams: 0, currency: 'USD' },
  'GET /links/options': LINK_OPTIONS,
  'GET /tags': TAGS,
  [`GET /links/${page.link.id}/page`]: page,
  'GET /overview': makeOverview(),
});

describe('Link page', () => {
  it('shows the chips, the counters and the strip of the link', async () => {
    mountPartner(`/links?open=${LINK.id}`, ALL_LEAVES, answers(makePage()));
    const page = await screen.findByRole('region', { name: 'Link YouTube description' });
    const chips = screen.getByRole('list', { name: 'Link facts' });
    expect(within(chips).getByText('Direct link')).toBeTruthy();
    expect(within(chips).getByText('c1')).toBeTruthy();
    expect(within(chips).getByText('tracker')).toBeTruthy();
    const counters = within(page).getByRole('group', { name: 'Counters' });
    expect(within(counters).getByRole('region', { name: 'New users' }).textContent).toContain('301');
    expect(within(counters).getByRole('region', { name: 'Returning users' }).textContent).toContain('88');
    expect(within(counters).getByRole('region', { name: 'Earned' }).textContent).toContain('$1,102.50');
    const strip = within(page).getByRole('list', { name: 'Link strip' });
    expect(strip.textContent).toContain('Podcast, Night Shift, from 90');
    expect(within(strip).getByText('https://podcasts.example/?ref=p_abc&click_id={click_id}')).toBeTruthy();
    expect(strip.textContent).toContain('50% of 301 new users');
    expect(strip.textContent).toContain('25%');
    expect(strip.textContent).toContain('20%');
  });

  it('draws the five cards, each reading its part of the Overview for the link', async () => {
    const calls = mountPartner(`/links?open=${LINK.id}`, ALL_LEAVES, answers(makePage()));
    for (const title of ['Users', 'Conversion', 'Daily', 'Geo', 'Payments']) expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    await waitFor(() => {
      const sections = calls.filter((c) => c.path === '/overview' && c.query.link === LINK.id).map((c) => c.query.section);
      expect(new Set(sections)).toEqual(new Set(['active', 'funnels', 'daily', 'geo', 'payments']));
    });
  });

  it('reads one card again over the range that its own picker names', async () => {
    const calls = mountPartner(`/links?open=${LINK.id}`, ALL_LEAVES, answers(makePage()));
    fireEvent.change(await screen.findByLabelText('Range of Geo'), { target: { value: '7d' } });
    await waitFor(() => expect(calls.some((c) => c.path === '/overview' && c.query.section === 'geo' && c.query.range === '7d')).toBe(true));
    expect(calls.some((c) => c.path === '/overview' && c.query.section === 'daily' && c.query.range === '7d')).toBe(false);
  });

  it('hides Earned when the server gives no earned sum, and draws no landing or bot section on a direct link', async () => {
    mountPartner(`/links?open=${LINK.id}`, ALL_LEAVES, answers(makePage({ counters: { newUsers: 3, returningUsers: 1, earnedMinor: undefined } })));
    const counters = await screen.findByRole('group', { name: 'Counters' });
    expect(within(counters).queryByRole('region', { name: 'Earned' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Landing' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Bot' })).toBeNull();
  });

  it('draws no Payments card for a viewer whose Overview holds no payments', async () => {
    const leaves = ALL_LEAVES.filter((l) => l !== 'payments.read');
    mountPartner(`/links?open=${LINK.id}`, leaves, { ...answers(makePage()), 'GET /overview': withoutKeys(makeOverview(), PAYMENT_KEYS) });
    expect(await screen.findByRole('heading', { name: 'Geo' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Payments' })).toBeNull();
    expect(document.body.textContent).not.toContain('Paid first');
  });

  it('draws the landing section for a landing link only', async () => {
    const landing = makeLink({ kind: 'landing' });
    mountPartner(`/links?open=${landing.id}`, ALL_LEAVES, answers(makePage({ link: landing })));
    expect(await screen.findByRole('heading', { name: 'Landing' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Bot' })).toBeNull();
  });

  it('draws the bot card of a bot link with the figures of the bot over the page range', async () => {
    const link = makeLink({ kind: 'bot' });
    const bot = makeBot({ state: 'suspended', reason: 'Telegram froze the bot.' });
    const calls = mountPartner(`/links?open=${link.id}`, ALL_LEAVES, { ...answers(makePage({ link, botId: BOT_ID })), [`GET /bots/${BOT_ID}`]: { ...BOT_PAGE, bot } });
    const card = await screen.findByRole('region', { name: 'Bot' });
    await waitFor(() => expect(within(card).getByText('Midnight Files')).toBeTruthy());
    expect(within(card).getByText('@midnightfiles_bot')).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'Copy @midnightfiles_bot' })).toBeTruthy();
    expect(within(card).getByText('Suspended')).toBeTruthy();
    expect(within(card).getByText('Telegram froze the bot.')).toBeTruthy();
    const figures = within(card).getByRole('group', { name: 'Bot figures' });
    expect(within(figures).getByRole('region', { name: 'Starts' }).textContent).toContain('1,284');
    expect(within(figures).getByRole('region', { name: 'Opens' }).textContent).toContain('1,102');
    expect(within(figures).getByRole('region', { name: 'Registered' }).textContent).toContain('412');
    fireEvent.change(screen.getByLabelText('Range of the counters'), { target: { value: '7d' } });
    await waitFor(() => expect(calls.some((c) => c.path === `/bots/${BOT_ID}` && c.query.range === '7d')).toBe(true));
  });

  it('opens from Open of the row menu and goes back to the grid', async () => {
    mountPartner('/links', ALL_LEAVES, answers(makePage()));
    const grid = await screen.findByRole('table', { name: 'Links' });
    fireEvent.click(within(grid).getByRole('button', { name: 'Row actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open' }));
    expect(await screen.findByRole('list', { name: 'Link strip' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All links' }));
    expect(await screen.findByRole('table', { name: 'Links' })).toBeTruthy();
  });
});
