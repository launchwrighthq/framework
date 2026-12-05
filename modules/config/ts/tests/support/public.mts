// A registry with public keys, for the public route and `publicValues`.
import { z } from '@launchwrighthq/kernel';
import { defineConfigRegistry } from '../../src/index.mts';

export const publicRegistry = defineConfigRegistry(
  z.object({
    site: z.object({
      title: z.string().describe('The site title').meta({ public: true }),
      signup_open: z.boolean().describe('Whether sign-up is open').meta({ public: true }),
      admin_note: z.string().describe('A note for the operators'),
    }),
  }),
  { site: { title: 'Launch', signup_open: true, admin_note: 'internal' } },
);
