import { routes } from '@launchwrighthq/http';
import { receivePartner } from './http/hooks.mts';
import { currentReader } from './http/me.mts';
import * as notes from './http/notes.mts';

/** Every route group of playground. Endpoints live in `http/<resource>.mts`. */
export default routes((r) => {
  r.group({ name: 'public', locales: 'prefix' }, (g) => {
    g.page('/', 'home'); // apps/client/src/pages/home.page.tsx
    g.page('/discover', 'discover');
  });

  // The sign-in pages of the auth stubs (apps/client/src/pages/auth/).
  r.group({ name: 'sign-in', locales: 'none' }, (g) => {
    g.page('/sign-in', 'auth/sign-in');
    g.page('/two-factor', 'auth/two-factor');
  });

  r.group({ name: 'account', locales: 'none', auth: 'session' }, (g) => {
    g.page('/profile', 'profile');
    g.page('/security', 'auth/security');
    g.get('/me', currentReader);
  });

  // The Mini App page of the reader (apps/client/src/pages/reader.page.tsx), at <mount>/reader.
  r.group({ name: 'mini', locales: 'none' }, (g) => {
    g.page('/reader', 'reader');
  });

  r.group({ name: 'system', locales: 'none' }, (g) => {
    g.get('/status', () => ({ ok: true }));
    g.post('/hooks/partner', receivePartner, { csrf: false });
  });

  r.api({ version: 'v0' }, (a) => {
    a.get('/notes', notes.listNotes);
  });

  r.api({ version: 'v1', auth: ['session', 'api-key'] }, (a) => {
    a.get('/notes', notes.listNotes, { id: 'notes.list' });
    a.post('/notes', notes.createNote, { id: 'notes.create' });
  });

  r.api({ version: 'v2', auth: ['session', 'api-key'] }, (a) => {
    a.get('/notes', notes.listNotesV2, { id: 'notes.list.v2' });
  });
});
