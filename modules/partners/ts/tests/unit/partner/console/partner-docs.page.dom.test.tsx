/** @jsxImportSource react */
// The API docs tab in jsdom: the contents by group, one route with its head, its field table and
// its example from the Markdown of the catalogue, and the two downloads.
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, cells, mountPartner } from '../../../support/console.tsx';
import { DOCS } from '../../../support/console/integration-pages.mts';
import { ALL_LEAVES } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const ANSWERS: Answers = { 'GET /api-docs': DOCS };
const API_ON = { features: ['api'] };

describe('API docs page', () => {
  it('lists each group of the catalogue with its routes', async () => {
    mountPartner('/integrations/docs', ALL_LEAVES, ANSWERS, API_ON);
    const contents = await screen.findByRole('navigation', { name: 'Contents' });
    expect(within(contents).getByRole('button', { name: 'Links 1' })).toBeTruthy();
    expect(within(contents).getByRole('button', { name: 'Create a link' })).toBeTruthy();
    expect(screen.getByText('v1, 2 routes')).toBeTruthy();
  });

  it('draws the head, the fields and the example of a chosen route', async () => {
    mountPartner('/integrations/docs', ALL_LEAVES, ANSWERS, API_ON);
    fireEvent.click(await screen.findByRole('button', { name: 'Create a link' }));
    const route = await screen.findByRole('article', { name: 'Create a link' });
    expect(within(route).getByText('tool links_create')).toBeTruthy();
    expect(within(route).getByText('Idempotency-Key')).toBeTruthy();
    const name = within(route).getByText('name').closest('tr');
    expect(cells(name)).toEqual(['name', 'string', 'yes', '1 to 40 characters.']);
    expect(within(route).getByText('{ "name": "Winter giveaway" }')).toBeTruthy();
  });

  it('links the Markdown and OpenAPI downloads of the partner console', async () => {
    mountPartner('/integrations/docs', ALL_LEAVES, ANSWERS, API_ON);
    const markdown = await screen.findByRole('link', { name: 'Download .md' });
    expect(markdown.getAttribute('href')).toBe('/v1/partner-console/api-docs/markdown');
    expect(screen.getByRole('link', { name: 'OpenAPI' }).getAttribute('href')).toBe('/v1/partner-console/api-docs/openapi');
  });
});
