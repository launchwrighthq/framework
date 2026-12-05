// The Solid pages of the adapter tests: a root with links, pages with `load` and `head`, a page
// that differs between the server and the client, `ClientOnly`, a page with `ssr` false, a
// Suspense page, a Mini App page and a page of server facts. vite-plugin-solid compiles this file
// with `ssr: true`: SSR output in the node project, hydratable DOM output in the dom project.
import { RelativeTime, Timeline } from '@launchwrighthq/ui/solid';
import { createResource, For, type JSX, Show, Suspense } from 'solid-js';
import { isServer } from 'solid-js/web';
import type { RootModule } from '../../../src/services/page.mts';
import {
  ClientOnly,
  head,
  type LoadArgs,
  loader,
  notFound,
  type PageModule,
  type PageProps,
  redirect,
  SessionGate,
  type SolidPage,
  useMiniApp,
  useStore,
  useViewport,
} from '../../../src/solid/index.mts';
import { FACTS } from './document.mts';

export { ROUTES } from './document.mts';

export interface PagesApi {
  items(): Promise<string[]>;
}

/** The `load` calls of each page in this module instance. */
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


function Shell(props: { children?: JSX.Element }): JSX.Element {
  return (
    <div class="shell">
      <nav>
        <a href="/">Home</a>
        <a href="/discover">Discover</a>
        <a href="/u/7">Profile</a>
        <a href="/old">Old</a>
        <a href="/gone">Gone</a>
        <a href="/discover" data-lw-reload>
          Reload
        </a>
      </nav>
      <main>{props.children}</main>
    </div>
  );
}

export const root: RootModule<SolidPage> = {
  default: Shell as unknown as SolidPage,
  notFound: () => <h1>Nothing here</h1>,
  error: () => <h1>Broken</h1>,
};

const homeLoad = loader(async ({ api }: LoadArgs<PagesApi>) => {
  counted('home');
  return { items: await api.items() };
});

function Home(props: PageProps<typeof homeLoad>): JSX.Element {
  return (
    <section>
      <h1>Home</h1>
      <ul>
        <For each={props.data.items}>{(item) => <li>{item}</li>}</For>
      </ul>
    </section>
  );
}

const discoverLoad = loader(() => {
  counted('discover');
  return { picks: ['north', 'south'] };
});

function Discover(props: PageProps<typeof discoverLoad>): JSX.Element {
  return (
    <section>
      <h1>Discover</h1>
      <p class="picks">{props.data.picks.join(', ')}</p>
    </section>
  );
}

const profileLoad = loader(({ params }: LoadArgs) => {
  counted('profile');
  return { id: params.id ?? '' };
});

function Profile(props: PageProps<typeof profileLoad>): JSX.Element {
  return (
    <section>
      <h1>Profile {props.data.id}</h1>
    </section>
  );
}

const chatLoad = loader(() => {
  counted('chat');
  return { messages: ['hi', 'there'] };
});

function Chat(props: PageProps<typeof chatLoad>): JSX.Element {
  return (
    <section>
      <h1>Chat</h1>
      <p class="messages">{props.data.messages.join(',')}</p>
    </section>
  );
}

function Slow(): JSX.Element {
  const [value] = createResource(() => slow.promise);
  return (
    <section>
      <Suspense fallback={<p>waiting</p>}>
        <p class="slow">{value()}</p>
      </Suspense>
    </section>
  );
}

function Reader(): JSX.Element {
  const state = useStore(useMiniApp()!.session.state);
  const name = (): string => {
    const s = state();
    return s.status === 'ready' ? String((s.session as { user: { name: string } }).user.name) : '';
  };
  return <p class="reader">{name()}</p>;
}

function Mini(): JSX.Element {
  return (
    <section>
      <h1>Mini</h1>
      <SessionGate pending={<p class="reader">Guest</p>}>
        <Reader />
      </SessionGate>
    </section>
  );
}

function Facts(): JSX.Element {
  const viewport = useViewport();
  return (
    <section>
      <RelativeTime at={FACTS.now - 5 * 60_000} />
      <Timeline label="History" events={[{ id: 'made', at: FACTS.now, title: 'Made' }]} />
      <p class="viewport">{viewport()}</p>
    </section>
  );
}

const page = (component: SolidPage, extra: Partial<PageModule<SolidPage>> = {}): PageModule<SolidPage> => ({ default: component, ...extra });

export const pages: Record<string, PageModule<SolidPage> | (() => Promise<PageModule<SolidPage>>)> = {
  home: page(Home as SolidPage, { load: homeLoad, head: head<typeof homeLoad>(() => ({ title: 'Home' })) }),
  discover: async () => page(Discover as SolidPage, { load: discoverLoad, head: head<typeof discoverLoad>(() => ({ title: 'Discover' })) }),
  profile: page(Profile as SolidPage, { load: profileLoad, head: head<typeof profileLoad>(({ data }) => ({ title: `Profile ${data.id}` })) }),
  clock: page(() => <p>{String(Date.now())}</p>),
  structure: page(() => (
    <section>
      <Show when={!isServer}>
        <article>client only</article>
      </Show>
    </section>
  )),
  camera: page(() => (
    <section>
      <h1>Camera</h1>
      <ClientOnly fallback={<div class="camera-fallback">Camera loading</div>}>
        <video class="camera" />
      </ClientOnly>
    </section>
  )),
  chat: page(Chat as SolidPage, { ssr: false, load: chatLoad, fallback: () => <p class="chat-fallback">Loading chat</p> }),
  slow: page(Slow),
  old: page(() => <p>never</p>, { load: () => redirect('/discover') }),
  gone: page(() => <p>never</p>, { load: () => notFound() }),
  mini: page(Mini),
  facts: page(Facts),
};
