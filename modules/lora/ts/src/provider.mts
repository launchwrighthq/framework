import { DB } from '@launchwrighthq/db';
import { CLOCK, CONFIG, EVENTS, provider } from '@launchwrighthq/kernel';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { type LoraConfig, loraConfig } from './config.mts';
import { loraPermissions } from './permissions.mts';
import { LoraService } from './services/catalog.mts';
import { LORA } from './tokens.mts';

/** Registers the `lora.*` leaves and binds `LORA` to the catalog on `DB`. It needs `db` and `rbac`. */
export const loraProvider = provider({
  name: 'lora',
  requires: ['kernel', 'db', 'rbac'],
  config: { section: 'lora', schema: loraConfig },
  register(app) {
    app.get(PERMISSIONS).register(loraPermissions);
    const cfg = app.get(CONFIG).section<LoraConfig>('lora');
    app.singleton(
      LORA,
      (c) =>
        new LoraService(
          {
            get db() {
              return c.get(DB);
            },
            get rbac() {
              return c.get(RBAC);
            },
            get clock() {
              return c.get(CLOCK);
            },
            get events() {
              return c.getOr(EVENTS, undefined);
            },
          },
          cfg,
        ),
    );
  },
});
