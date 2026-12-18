/** @jsxImportSource solid-js */
// The back button of the host on a screen below Home. Telegram shows it above the Mini App while a
// screen holds a handler; the web and the PWA have none, so there the call does nothing.
import { platform } from '@launchwrighthq/client';
import { onCleanup, onMount } from 'solid-js';

/** Shows the host back button while the screen is mounted. A click goes one step back in the history. */
export function useHostBack(): void {
  onMount(() => onCleanup(platform().onBack(() => history.back())));
}
