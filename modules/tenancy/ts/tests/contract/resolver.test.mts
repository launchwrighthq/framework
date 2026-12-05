import { runContract } from '@launchwrighthq/kernel/testing';
import {
  FakeTenantResolver,
  HeaderTenantResolver,
  HostTenantResolver,
  PathTenantResolver,
  SingleTenantResolver,
} from '../../src/index.mts';
import { resolverContract } from '../../src/testing/index.mts';

runContract(resolverContract, () => new FakeTenantResolver({ hosts: { 'acme.example.test': { by: 'slug', slug: 'acme' } } }));
runContract(resolverContract, () => new HostTenantResolver({ baseDomains: ['example.test'] }));
runContract(resolverContract, () => new HostTenantResolver({ baseDomains: ['example.test'], customDomains: false }));
runContract(resolverContract, () => new HeaderTenantResolver());
runContract(resolverContract, () => new PathTenantResolver());
runContract(resolverContract, () => new SingleTenantResolver());
