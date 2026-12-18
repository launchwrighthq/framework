// The routes that the example recorder visits, from the page list of a console app.
import { describe, expect, it } from 'vitest';
import { consolePage, type ConsolePageInput, type PageEntry } from '../../../../src/react/index.mts';
import { exampleRoutes, sectionTabRoutes, sidebarRoutes } from '../../../../src/react/services/example-routes.mts';

const View = (): null => null;

function entry(meta: ConsolePageInput, module?: string): PageEntry {
  return { ...(module === undefined ? {} : { module }), page: { meta: consolePage(meta), default: View } };
}

const PAGES: PageEntry[] = [
  entry({ path: '/', permission: null, nav: { group: 'overview', label: 'Home', order: 1 } }, 'console'),
  entry({ path: '/users', permission: 'users.read', nav: { group: 'people', label: 'Users' } }, 'auth'),
  entry({ path: '/users/:id', permission: 'users.read' }, 'auth'),
  entry({ path: '/queue', permission: 'queue.read', nav: { group: 'operations', label: 'Queue' }, navTabs: [{ group: 'operations', label: 'Workers', tab: 'workers' }] }),
  entry({ path: '/payouts', permission: 'payouts.read', feature: 'payouts', nav: { group: 'commerce', label: 'Payouts' } }),
  entry({ path: '/tenants', permission: 'tenancy.read', scope: 'platform', nav: { group: 'settings', label: 'Tenants' } }),
  entry({ path: '/links', permission: 'links.read', kinds: ['partner'], nav: { group: 'overview', label: 'Links' } }),
];

describe('sidebarRoutes', () => {
  it('gives each sidebar link of an operator with every leaf, module and switch', () => {
    expect(sidebarRoutes({ pages: PAGES })).toEqual(['/', '/users', '/queue', '/queue?tab=workers', '/payouts', '/tenants']);
  });

  it('follows the kind and the tenant flag of the app', () => {
    expect(sidebarRoutes({ pages: PAGES, kind: 'partner' })).toEqual(['/links']);
    expect(sidebarRoutes({ pages: PAGES, tenant: true })).not.toContain('/tenants');
  });
});

const SECTION: PageEntry[] = [
  entry({ path: '/referrals', permission: 'referrals.read', nav: { group: 'growth', label: 'Referrals' }, section: 'Referrals', tab: { label: 'Claims', order: 10 } }, 'referrals'),
  entry({ path: '/referrals/network', permission: 'referrals.read', section: 'Referrals', tab: { label: 'Network', order: 30 } }, 'referrals'),
  entry({ path: '/referrals/rates', permission: 'referrals.read', section: 'Referrals', tab: { label: 'Rates', order: 20 } }, 'referrals'),
  entry({ path: '/payouts/:view?', permission: 'payouts.read', section: 'Payouts', tab: { label: 'All' } }),
  entry({ path: '/payouts/:id/lines', permission: 'payouts.read', section: 'Payouts', tab: { label: 'Lines' } }),
  entry({ path: '/links/stats', permission: 'links.read', kinds: ['partner'], section: 'Links', tab: { label: 'Stats' } }),
];

describe('sectionTabRoutes', () => {
  it('gives each tab page of each section bar in bar order, with no path param', () => {
    expect(sectionTabRoutes({ pages: SECTION })).toEqual(['/referrals', '/referrals/rates', '/referrals/network', '/payouts']);
  });

  it('follows the kind of the app', () => {
    expect(sectionTabRoutes({ pages: SECTION, kind: 'partner' })).toEqual(['/links/stats']);
  });
});

describe('exampleRoutes', () => {
  it('adds the UI elements page of each story group after the sidebar links', () => {
    const stories = [{ group: 'Inputs' }, { group: 'Controls' }, { group: 'Inputs' }, { group: 'Shop Widgets' }];
    expect(exampleRoutes({ pages: PAGES.slice(0, 2) }, stories)).toEqual(['/', '/users', '/ui-elements/controls', '/ui-elements/inputs', '/ui-elements/shop-widgets']);
  });

  it('adds each section tab page that no sidebar link opens after the sidebar links', () => {
    const routes = exampleRoutes({ pages: [...PAGES.slice(0, 2), ...SECTION] }, [{ group: 'Inputs' }]);
    expect(routes).toEqual(['/', '/users', '/referrals', '/referrals/rates', '/referrals/network', '/payouts', '/ui-elements/inputs']);
  });
});
