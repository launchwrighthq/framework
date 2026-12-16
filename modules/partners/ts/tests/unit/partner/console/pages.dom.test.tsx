/** @jsxImportSource react */
// The product entries of the partner console: a page or a widget of the product comes after the
// framework ones, and one that takes a framework path or id is refused at registration.
import { consolePage, defineWidget } from '@launchwrighthq/console/react';
import { describe, expect, it } from 'vitest';
import { PARTNER_WIDGETS, type PartnerWidget, partnerWidgets } from '../../../../src/partner/console/overview-catalogue.tsx';
import { PARTNER_PAGES, partnerConsoleProps, partnerPages } from '../../../../src/partner/console/pages.mts';

const page = (path: string) => ({ module: 'podcasts', page: { meta: consolePage({ path, permission: null, kinds: ['partner'], title: 'Shows' }), default: () => null } });

const widget = (id: string): PartnerWidget => ({ def: defineWidget({ id, title: 'Shows', component: () => null }), leaves: ['overview.read'], size: 2 });

describe('partnerPages', () => {
  it('adds the product pages after the framework pages', () => {
    const shows = page('/shows');
    expect(partnerPages([shows])).toEqual([...PARTNER_PAGES, shows]);
  });

  it('refuses a product page on the path of a framework page', () => {
    expect(() => partnerConsoleProps({ pages: [page('/links')] })).toThrow(expect.objectContaining({ code: 'partners.page.duplicate', context: { key: '/links' } }));
  });
});

describe('partnerWidgets', () => {
  it('adds the product widgets after the framework widgets', () => {
    const shows = widget('podcasts.shows');
    expect(partnerWidgets([shows])).toEqual([...PARTNER_WIDGETS, shows]);
  });

  it('refuses a product widget with the id of a framework widget', () => {
    expect(() => partnerWidgets([widget('partner.tiles')])).toThrow(expect.objectContaining({ code: 'partners.widget.duplicate', context: { key: 'partner.tiles' } }));
  });
});
