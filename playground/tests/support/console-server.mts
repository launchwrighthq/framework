// The server half of the console mount check. A Vite SSR server loads this file, so the booted
// playground runs in Node module form while the test mounts the React console in jsdom.
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { type Booted, bootPlayground, signedIn } from './playground.mts';

let booted: Booted | undefined;

async function server(): Promise<Booted> {
  booted ??= await bootPlayground();
  return booted;
}

/** Boots the server. A test file calls it in `beforeAll`, so the timers of the app start before any test. */
export async function boot(): Promise<void> {
  await server();
}

/**
 * A session cookie for a new operator with `console.enter` and each of `leaves` that a module
 * registers. Returns the cookie and the leaves the operator holds.
 */
export async function signIn(leaves: string[]): Promise<{ cookie: string; held: string[] }> {
  const b = await server();
  const known = new Set(b.app.get(PERMISSIONS).all());
  const held = ['console.enter', ...leaves.filter((l) => known.has(l) && l !== 'console.enter')];
  const { cookie } = await signedIn(b.app, held);
  return { cookie, held };
}

/** A call to the booted playground. The answer is plain data; the test makes a Response of it. */
export async function request(path: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  const res = await (await server()).hono.request(`https://playground.test${path}`, init);
  return { status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() };
}

export async function close(): Promise<void> {
  await booted?.app.shutdown();
  booted = undefined;
}
