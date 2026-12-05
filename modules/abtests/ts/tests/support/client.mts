// A client store on a memory storage with a post that records each body, and a launch answer
// signed for the subject of the moment as the server signs it.
import { type AbtestEventBody, type AbtestsClient, createAbtests, type LaunchAnswer } from '../../src/client/index.mts';
import { ProofSigner } from '../../src/services/proof.mts';

export interface ClientHarness {
  client: AbtestsClient;
  posts: Array<AbtestEventBody & { surface: string }>;
  storage: Map<string, string>;
}

export function clientHarness(opts: { fail?: boolean; storage?: Map<string, string>; load?: () => Promise<LaunchAnswer> } = {}): ClientHarness {
  const storage = opts.storage ?? new Map<string, string>();
  const posts: ClientHarness['posts'] = [];
  let n = 0;
  const client = createAbtests({
    surface: 'web',
    controls: { 'home.hero': 'plain', 'pricing.page': 'a' },
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) },
    uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    post: async (body) => {
      posts.push(body);
      if (opts.fail) throw new Error('offline');
    },
    ...(opts.load === undefined ? {} : { load: opts.load }),
    onError: () => undefined,
  });
  return { client, posts, storage };
}

const NOW = Date.UTC(2026, 10, 13, 10);

export interface LaunchServer {
  /** The launch answer of the subject now: `home.hero` in `group`, with its proof. */
  load(): Promise<LaunchAnswer>;
  /** The subject of the next answers: the user after a sign-in. */
  become(subjectId: string): void;
  /** True when the server takes `proof` for this subject and group of `home.hero`. */
  accepts(subjectId: string, group: string, proof: string | undefined): boolean;
  loads(): number;
}

/** A server that keeps `group` for every subject, as it does when a user adopts the exposure of their visitor. */
export function launchServer(group: string, first = 'visitor-1'): LaunchServer {
  const signer = new ProofSigner('abtests-client-test-secret-0123456789abcdef', 7 * 86_400_000);
  let subject = first;
  let loads = 0;
  return {
    load: async () => {
      loads += 1;
      return { groups: { 'home.hero': group }, proofs: { 'home.hero': signer.sign('home.hero', subject, group, NOW) } };
    },
    become: (subjectId) => {
      subject = subjectId;
    },
    accepts: (subjectId, g, proof) => signer.verify('home.hero', subjectId, g, proof, NOW),
    loads: () => loads,
  };
}
