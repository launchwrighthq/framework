import { routes } from '@launchwrighthq/http';

/** Every route group of __NAME__. Endpoints live in `http/<resource>.mts`. */
export default routes((r) => {
  r.group({ name: 'public' }, (g) => {
    g.get('/status', () => ({ ok: true }));
  });
});
