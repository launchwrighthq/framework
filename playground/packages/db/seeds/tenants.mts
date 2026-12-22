// `lw db seed tenants`: a second tenant beside the default one, with one note. The config gives it
// the host `studio.localhost` (`tenancy.resolve.drivers.host.hosts`). A second run changes nothing.
import { asTenant, type Seed } from '@launchwrighthq/db';
import { seedDefaultTenant } from '@launchwrighthq/tenancy';
import { tenants } from '@launchwrighthq/tenancy/schema';
import { notes } from '../src/schema/notes.mts';

export const SECOND_TENANT = { slug: 'studio', name: 'Studio' };
export const SECOND_TENANT_NOTE = 'First note of the studio';

const seed: Seed = async ({ db, out }) => {
  await seedDefaultTenant(db);
  const [tenant] = await db.insert(tenants).values(SECOND_TENANT).onConflictDoNothing({ target: tenants.slug }).returning({ id: tenants.id });
  if (tenant === undefined) {
    out(`tenant ${SECOND_TENANT.slug} exists`);
    return;
  }
  await asTenant(tenant.id, () => db.insert(notes).values({ title: SECOND_TENANT_NOTE }));
  out(`seeded tenant ${SECOND_TENANT.slug}`);
};

export default seed;
