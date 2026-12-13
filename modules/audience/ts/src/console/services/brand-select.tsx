/** @jsxImportSource react */
// The brand select of the Audience page: with `tenancy` on and two or more tenants of the
// operator, "All brands" or one tenant. The pick goes to the URL as `tenant=`, and each card sends it.
import { PageActions, useConsole, usePoll, useSearchParams } from '@launchwrighthq/console/react';
import { Select } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback } from 'react';

/** `GET /v1/console/tenants/mine` of `tenancy`. A local copy: audience does not depend on `tenancy`. */
interface TenantOption {
  id: string;
  name: string;
}

export const TENANT_KEY = 'tenant';

/** The tenant of the URL, or null for every brand. */
export function useBrand(): [string | null, (tenant: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const pick = useCallback(
    (tenant: string | null) => {
      const next = new URLSearchParams(params);
      if (tenant === null) next.delete(TENANT_KEY);
      else next.set(TENANT_KEY, tenant);
      setParams(next);
    },
    [params, setParams],
  );
  return [params.get(TENANT_KEY) || null, pick];
}

export function BrandSelect({ tenant, onPick }: { tenant: string | null; onPick: (tenant: string | null) => void }): ReactNode {
  const { client, me } = useConsole();
  const on = me.modules.includes('tenancy');
  const load = useCallback((signal: AbortSignal) => client.get<TenantOption[]>('/tenants/mine', undefined, signal), [client]);
  const tenants = usePoll(load, null, { skip: !on, cacheKey: 'audience:tenants' }).data ?? [];
  if (!on || tenants.length < 2) return null;
  return (
    <PageActions>
      <Select
        label="Brand"
        className="lw-audience-brand"
        options={[{ value: '', label: 'All brands' }, ...tenants.map((t) => ({ value: t.id, label: t.name }))]}
        value={tenant ?? ''}
        onChange={(e) => onPick(e.target.value === '' ? null : e.target.value)}
      />
    </PageActions>
  );
}
