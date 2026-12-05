// The client entry of the Mini App dev surface: the reader page of apps/client in the Mini App
// context. `startMiniApp` posts `initData` to the `auth` route `telegram.initdata`.
import { startMiniApp } from '@launchwrighthq/client';
import { MiniAppContext } from '@launchwrighthq/client/solid';
import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import Reader from '../../../apps/client/src/pages/reader.page.tsx';

const mini = startMiniApp({ path: '/account/auth/telegram/initdata' });
const host = document.getElementById('app');
if (host === null) throw new Error('tests/support/mini-dev/index.html has no #app element');
render(
  () =>
    createComponent(MiniAppContext.Provider, {
      value: mini,
      get children() {
        return createComponent(Reader, {});
      },
    }),
  host,
);
