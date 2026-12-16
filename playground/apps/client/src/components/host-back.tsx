/** @jsxImportSource solid-js */
// The back button of the host on a page below home. Telegram shows it above the Mini App while a
// page holds a handler; the web and the PWA have none, so there the call does nothing.
import { platform } from '@launchwrighthq/client';
import { onCleanup, onMount } from 'solid-js';

/** Shows the host back button while the page is mounted. A click goes one step back in the history. */
export function useHostBack(): void {
  onMount(() => onCleanup(platform().onBack(() => history.back())));
}
