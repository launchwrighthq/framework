/** @jsxImportSource react */
// The React pages of the adapter tests: a root with links, pages with `load` and `head`, a page
// that differs between the server and the client, `ClientOnly`, a page with `ssr` false, a
// Suspense page and a Mini App page. The same routes as the Solid pages.
import { type ReactNode, Suspense, use } from 'react';
import type { RootModule } from '../../../src/services/page.mts';
import {
  ClientOnly,
  head,
  type LoadArgs,
  loader,
  notFound,
  type PageModule,
  type PageProps,
  type ReactPage,
  redirect,
  SessionGate,
  useMiniApp,
  useStore,
} from '../../../src/react/index.mts';
import { reactAdapter } from '../../../src/react/services/server.mts';
import { type DocumentOptions, type PageDocument, pageDocument, ROUTES } from '../solid/document.mts';

export interface PagesApi {
  items(): Promise<string[]>;
}

/** The `load` calls of each page. */
export const loads: Record<string, number> = {};

function counted(page: string): void {
  loads[page] = (loads[page] ?? 0) + 1;
}

/** The promise that the Suspense page waits for. `holdSlow` gives a new one. */
export const slow = { promise: Promise.resolve('ready'), release: (_value: string): void => undefined };

export function holdSlow(): void {
  slow.promise = new Promise<string>((resolve) => {
    slow.release = resolve;
  });
}

/** The side that renders the structure page. The tests set it to `client` before they start the client. */
export const side = { current: 'server' };

function Shell({ children }: { children?: ReactNode }): ReactNode {
  return (
    <div className="shell">
      <nav>
        <a href="/">Home</a>
        <a href="/discover">Discover</a>
        <a href="/u/7">Profile</a>
        <a href="/old">Old</a>
        <a href="/gone">Gone</a>
        <a href="/discover" data-lw-reload="">
          Reload
        </a>
      </nav>
      <main>{children}</main>
    </div>
  );
}

export const root: RootModule<ReactPage> = {
  default: Shell as unknown as ReactPage,
  notFound: () => <h1>Nothing here</h1>,
  error: () => <h1>Broken</h1>,
};

const homeLoad = loader(async ({ api }: LoadArgs<PagesApi>) => {
  counted('home');
  return { items: await api.items() };
});

function Home({ data }: PageProps<typeof homeLoad>): ReactNode {
  return (
    <section>
      <h1>Home</h1>
      <ul>
        {data.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

const discoverLoad = loader(() => {
  counted('discover');
  return { picks: ['north', 'south'] };
});

function Discover({ data }: PageProps<typeof discoverLoad>): ReactNode {
  return (
    <section>
      <h1>Discover</h1>
      <p className="picks">{data.picks.join(', ')}</p>
    </section>
  );
}

const profileLoad = loader(({ params }: LoadArgs) => {
  counted('profile');
  return { id: params.id ?? '' };
});

function Profile({ data }: PageProps<typeof profileLoad>): ReactNode {
  return (
    <section>
      <h1>{`Profile ${data.id}`}</h1>
    </section>
  );
}

const chatLoad = loader(() => {
  counted('chat');
  return { messages: ['hi', 'there'] };
});

function Chat({ data }: PageProps<typeof chatLoad>): ReactNode {
  return (
    <section>
      <h1>Chat</h1>
      <p className="messages">{data.messages.join(',')}</p>
    </section>
  );
}

function SlowValue(): ReactNode {
  return <p className="slow">{use(slow.promise)}</p>;
}

function Slow(): ReactNode {
  return (
    <section>
      <Suspense fallback={<p>waiting</p>}>
        <SlowValue />
      </Suspense>
    </section>
  );
}

function Reader(): ReactNode {
  const state = useStore(useMiniApp()!.session.state);
  return <p className="reader">{state.status === 'ready' ? String((state.session as { user: { name: string } }).user.name) : ''}</p>;
}

function Mini(): ReactNode {
  return (
    <section>
      <h1>Mini</h1>
      <SessionGate pending={<p className="reader">Guest</p>}>
        <Reader />
      </SessionGate>
    </section>
  );
}

const page = (component: ReactPage, extra: Partial<PageModule<ReactPage>> = {}): PageModule<ReactPage> => ({ default: component, ...extra });

export const pages: Record<string, PageModule<ReactPage> | (() => Promise<PageModule<ReactPage>>)> = {
  home: page(Home as ReactPage, { load: homeLoad, head: head<typeof homeLoad>(() => ({ title: 'Home' })) }),
  discover: async () => page(Discover as ReactPage, { load: discoverLoad, head: head<typeof discoverLoad>(() => ({ title: 'Discover' })) }),
  profile: page(Profile as ReactPage, { load: profileLoad, head: head<typeof profileLoad>(({ data }) => ({ title: `Profile ${data.id}` })) }),
  clock: page(() => <p>{String(Date.now())}</p>),
  structure: page(() => <section>{side.current === 'client' ? <article>client only</article> : null}</section>),
  camera: page(() => (
    <section>
      <h1>Camera</h1>
      <ClientOnly fallback={<div className="camera-fallback">Camera loading</div>}>
        <video className="camera" />
      </ClientOnly>
    </section>
  )),
  chat: page(Chat as ReactPage, { ssr: false, load: chatLoad, fallback: () => <p className="chat-fallback">Loading chat</p> }),
  slow: page(Slow),
  old: page(() => <p>never</p>, { load: () => redirect('/discover') }),
  gone: page(() => <p>never</p>, { load: () => notFound() }),
  mini: page(Mini),
};

/** The items that `load` of home reads on the server. */
export const SERVER_ITEMS = ['gamma', 'delta'];

/** The server document of a path of the test pages, rendered with the React adapter. */
export function renderDocument(path: string, opts: Pick<DocumentOptions<unknown>, 'facts' | 'complete' | 'mini' | 'base'> = {}): Promise<PageDocument> {
  side.current = 'server';
  const api: PagesApi = { items: async () => SERVER_ITEMS };
  return pageDocument(path, { adapter: reactAdapter(), pages, root, routes: ROUTES, api, ...opts });
}
