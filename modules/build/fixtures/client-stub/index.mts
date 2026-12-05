// A fake of `@launchwrighthq/client` with the payload reader that `virtual:lw-routes` calls.
export function readPayload(): { routes: Array<{ path: string; page: string }> } {
  return { routes: [{ path: '/', page: 'home' }] };
}
