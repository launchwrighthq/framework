/** @jsxImportSource solid-js */
import { head as defineHead, loader, type PageProps } from '@launchwrighthq/client/solid';
import { useHostBack } from '../components/host-back.tsx';

export const load = loader(async ({ query }) => ({ q: query['q'] ?? '' }));

export const head = defineHead<typeof load>(() => ({ title: 'Discover' }));

/** A second public page in the `prefix` locale group. */
export default function Discover(props: PageProps<typeof load>) {
  useHostBack();
  return (
    <main>
      <h1>Discover</h1>
      <p>{props.data.q}</p>
    </main>
  );
}
