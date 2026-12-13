/** @jsxImportSource react */
// The Pages by SEO card in jsdom: the entity noun of the answer as the title and column, the rank,
// and the link of each entity to its product page.
import { clearPollCache } from '@launchwrighthq/console/react';
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SEO_PAGES } from '../../../support/answers.mts';
import { mountAudience } from '../../../support/console-app.tsx';

beforeAll(async () => {
  await import('../../../../src/console/services/world-map.tsx');
});

afterEach(() => {
  cleanup();
  clearPollCache();
});

describe('SeoPagesCard', () => {
  it('names the card after the entity and links each entity', async () => {
    mountAudience();
    const card = await screen.findByRole('region', { name: `${SEO_PAGES.label} by SEO` });
    const table = await within(card).findByRole('table', { name: `${SEO_PAGES.label} by SEO` });
    const [row] = SEO_PAGES.rows;
    const link = await within(table).findByRole('link', { name: row?.title ?? '' });
    expect(link.getAttribute('href')).toBe(row?.href);
    const cells = [...(link.closest('tr')?.querySelectorAll('td') ?? [])].map((c) => c.textContent);
    expect(cells).toEqual(['1', row?.title, '560', '2,447', '2.7']);
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toContain(SEO_PAGES.label);
  });

  it('keeps the plain title without an entity label', async () => {
    mountAudience({ answers: { '/audience/seo/pages': { ...SEO_PAGES, label: null } } });
    const card = await screen.findByRole('region', { name: 'Pages by SEO' });
    await within(card).findByRole('link', { name: SEO_PAGES.rows[0]?.title ?? '' });
    expect(within(card).getAllByRole('columnheader').map((h) => h.textContent)).toContain('Page');
    expect(screen.getByRole('region', { name: 'Pages by SEO' })).toBe(card);
  });
});
