/** @jsxImportSource solid-js */
// The parts around every page of the web client and of its Mini App: the wrapper of the page
// outlet, the page of a `notFound()` and the page of a failed `load`.
import type { SolidPage } from '@launchwrighthq/client/solid';
import type { JSX } from 'solid-js';
import './styles/root.css';

export default function Root(props: { children?: JSX.Element }) {
  return <div class="playground">{props.children}</div>;
}

export const notFound: SolidPage = () => (
  <main>
    <h1>Page not found</h1>
  </main>
);

export const error: SolidPage = () => (
  <main>
    <h1>Something went wrong</h1>
  </main>
);
