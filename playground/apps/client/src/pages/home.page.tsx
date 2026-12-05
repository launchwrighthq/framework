/** @jsxImportSource solid-js */
import { head as defineHead, loader, type PageProps } from '@launchwrighthq/client/solid';
import { createSignal } from 'solid-js';
import '../styles/home.css';

// The discover link keeps the locale segment of the home URL, such as `/pt` for pt-BR.
export const load = loader(async ({ locale, url }) => ({ locale, items: ['alpha', 'beta'], discover: `${url.pathname.replace(/\/$/, '')}/discover` }));

export const head = defineHead<typeof load>(({ data }) => ({ title: `Playground (${data.locale})` }));

/** The public home page: SSR with a loader, a client-router link, then an interactive counter after hydration. */
export default function Home(props: PageProps<typeof load>) {
  const [count, setCount] = createSignal(0);
  return (
    <main>
      <h1>Playground</h1>
      <p data-locale>{props.data.locale}</p>
      <ul class="home-items">
        {props.data.items.map((item) => (
          <li>{item}</li>
        ))}
      </ul>
      <a href={props.data.discover}>Discover</a>
      <button type="button" onClick={() => setCount(count() + 1)}>
        Clicked {count()}
      </button>
    </main>
  );
}
