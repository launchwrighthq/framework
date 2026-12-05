import { onMount } from 'solid-js';
import { session } from '@fixture/shared';

export default function Root(props: { children: unknown }) {
  onMount(() => document.body.classList.add('ready'));
  return (
    <main>
      {session.user}
      {props.children}
    </main>
  );
}
