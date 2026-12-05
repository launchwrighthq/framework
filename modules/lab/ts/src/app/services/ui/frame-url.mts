export interface FrameChoice {
  device: string;
  platform: string;
  theme: string;
  locale: string;
  state: string;
}

function frameQuery(c: FrameChoice, variant?: string): URLSearchParams {
  const query = new URLSearchParams();
  if (variant !== undefined) query.set('variant', variant);
  for (const key of ['device', 'platform', 'theme', 'locale', 'state'] as const) if (c[key] !== '') query.set(key, c[key]);
  return query;
}

/** The live frame page of one variant: `/lab/cell/:slug/:variant` with the switcher values. */
export function cellUrl(slug: string, variant: string, c: FrameChoice): string {
  return `/lab/cell/${encodeURIComponent(slug)}/${encodeURIComponent(variant)}?${frameQuery(c).toString()}`;
}

/** The custom page of an experiment in a device frame. It gets the variant and the switcher values in its query. */
export function customFrameUrl(customUrl: string, variant: string, c: FrameChoice): string {
  return `${customUrl}${customUrl.includes('?') ? '&' : '?'}${frameQuery(c, variant).toString()}`;
}

/** The file name that `lw lab shot` writes for one cell. */
export function shotName(variant: string, c: FrameChoice): string {
  return `${variant}-${c.state || 'default'}-${c.device}-${c.platform}.webp`;
}

/** The URL of the shot of one cell, if the experiment has it. */
export function shotUrl(shots: readonly string[], name: string): string | undefined {
  return shots.find((url) => url === name || url.endsWith(`/${name}`));
}

/** The state of one shot name of `variant`, or undefined when the name is of another variant, device or platform. */
function shotState(name: string, variant: string, tails: readonly string[]): string | undefined {
  if (!name.startsWith(`${variant}-`)) return undefined;
  const rest = name.slice(variant.length + 1);
  const tail = tails.find((t) => rest.endsWith(t) && rest.length > t.length);
  return tail === undefined ? undefined : rest.slice(0, -tail.length);
}

/**
 * The states of each variant that its shots name, in the order of the shots. The state `default`
 * is the name of a variant without states, so it gives no state.
 */
export function shotStates(shots: readonly string[], variants: readonly string[], devices: readonly string[], platforms: readonly string[]): Record<string, string[]> {
  const tails = devices.flatMap((d) => platforms.map((p) => `-${d}-${p}.webp`));
  const names = shots.map((url) => url.slice(url.lastIndexOf('/') + 1));
  const found: Record<string, string[]> = {};
  for (const variant of variants) {
    // A longer variant id such as `a-wide` owns its names, not the variant `a`.
    const longer = variants.filter((v) => v.startsWith(`${variant}-`));
    const own = names.filter((name) => !longer.some((v) => name.startsWith(`${v}-`)));
    const states = own.flatMap((name) => shotState(name, variant, tails) ?? []);
    if (states.length > 0) found[variant] = states.filter((s, i) => s !== 'default' && states.indexOf(s) === i);
  }
  return found;
}
