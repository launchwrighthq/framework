// @launchwrighthq/tenancy/console: the console endpoints of the `tenancy` module.
import type { ConsoleExtension } from '@launchwrighthq/console';
import { addDomain, listDomains, removeDomain, verifyDomain } from './http/domains.mts';
import { createTenant, getTenant, listTenants, myTenants, updateTenant } from './http/tenants.mts';

export { type DomainCheckView, domainCheckSchema, domainSchema, type DomainView } from './http/domains.mts';
export {
  type NewTenantInput,
  newTenantSchema,
  type TenantOptionView,
  tenantOptionSchema,
  type TenantPageView,
  tenantPageSchema,
  type TenantPatchInput,
  tenantPatchSchema,
  tenantSchema,
  type TenantView,
} from './http/tenants.mts';

/**
 * The tenancy endpoints under `/v1/console`. Pass it to `consoleRoutes(app, { extensions: [tenancyConsole] })`.
 *
 * - Custom domains of the tenant (`tenancy.domains`): `GET /domains`, `POST /domains`,
 *   `POST /domains/:id/verify`, `POST /domains/:id/remove`.
 * - Tenants of the platform: `GET /tenants`, `GET /tenants/:id` (`tenancy.read`), `POST /tenants`,
 *   `POST /tenants/:id` (`tenancy.write`). The service checks the leaf in the default tenant.
 * - The tenant switcher: `GET /tenants/mine` (`console.enter`). It comes before `/tenants/:id`, so it matches first.
 */
export const tenancyConsole: ConsoleExtension = {
  module: 'tenancy',
  endpoints(a) {
    a.get('/domains', listDomains, { id: 'console.tenancy.domains.list' });
    a.post('/domains', addDomain, { id: 'console.tenancy.domains.add' });
    a.post('/domains/:id/verify', verifyDomain, { id: 'console.tenancy.domains.verify' });
    a.post('/domains/:id/remove', removeDomain, { id: 'console.tenancy.domains.remove' });
    a.get('/tenants', listTenants, { id: 'console.tenancy.tenants.list' });
    a.get('/tenants/mine', myTenants, { id: 'console.tenancy.tenants.mine' });
    a.get('/tenants/:id', getTenant, { id: 'console.tenancy.tenants.get' });
    a.post('/tenants', createTenant, { id: 'console.tenancy.tenants.create' });
    a.post('/tenants/:id', updateTenant, { id: 'console.tenancy.tenants.update' });
  },
};
