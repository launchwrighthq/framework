// The contract suite of the AuthMethod kind. The case names are in fixtures/contract/method.cases.json.
import { HttpError } from '@launchwrighthq/http';
import { type Driver, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { type AuthMethod, METHOD_SPEC_VERSION, type MethodContext } from '../drivers/method/contract.mts';
import { assertFacts } from '../services/facts.mts';

/** One method under the contract suite: the method, its context and proofs. It is a `Driver`, so `runContract` takes it. */
export interface MethodHarness extends Driver {
  method: AuthMethod;
  ctx: MethodContext;
  /** A fresh valid proof for person 0 or 1. */
  proof(person: 0 | 1): Promise<unknown>;
  /** A proof with a forged signature or an unknown token. */
  forged(): Promise<unknown>;
  /** The input of `start`, for a method with the `start` capability. */
  startInput?: unknown;
  /** Two fresh proofs of one message, such as a code and a link, for a method that sends both. */
  pair?(): Promise<[unknown, unknown]>;
}

/** Wraps a method and its proofs as a `MethodHarness`. */
export function methodHarness(method: AuthMethod, ctx: MethodContext, rest: Pick<MethodHarness, 'proof' | 'forged' | 'startInput' | 'pair'>): MethodHarness {
  return {
    name: method.name,
    specVersion: method.specVersion,
    capabilities: method.capabilities,
    supports: (cap) => method.supports(cap),
    method,
    ctx,
    ...rest,
  };
}

async function refusal(p: Promise<unknown>): Promise<HttpError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(err instanceof HttpError)) throw new Error(`expected an HttpError, got ${err === undefined ? 'a result' : String(err)}`);
  return err;
}

function check(ok: boolean, message: string): void {
  if (!ok) throw new Error(message);
}


/** The contract suite of the `AuthMethod` kind. Run it with `runContract(methodContract, () => harness)`. */
export const methodContract = defineContract<MethodHarness>('auth.method', METHOD_SPEC_VERSION, [
  {
    name: 'gives an identity with a provider and a subject for a valid proof',
    async run(h) {
      const id = await h.method.verify(await h.proof(0), h.ctx);
      check(typeof id.provider === 'string' && id.provider !== '', 'provider is empty');
      check(typeof id.subject === 'string' && id.subject !== '', 'subject is empty');
      check(id.email === undefined || id.email === id.email.toLowerCase(), 'email is not lower case');
    },
  },
  {
    name: 'gives the same provider and subject for two proofs of one person',
    async run(h) {
      const a = await h.method.verify(await h.proof(0), h.ctx);
      const b = await h.method.verify(await h.proof(0), h.ctx);
      check(a.provider === b.provider && a.subject === b.subject, `${a.provider}/${a.subject} differs from ${b.provider}/${b.subject}`);
    },
  },
  {
    name: 'gives different subjects for two people',
    async run(h) {
      const a = await h.method.verify(await h.proof(0), h.ctx);
      const b = await h.method.verify(await h.proof(1), h.ctx);
      check(a.subject !== b.subject, 'two people got one subject');
    },
  },
  {
    name: 'gives identities of the provider that the method declares',
    async run(h) {
      if (h.method.provider === undefined) return;
      const id = await h.method.verify(await h.proof(0), h.ctx);
      check(id.provider === h.method.provider, `provider ${id.provider} is not the declared ${h.method.provider}`);
    },
  },
  {
    name: 'gives only flat facts that fit in the sign-in cookie',
    async run(h) {
      const { facts } = await h.method.verify(await h.proof(0), h.ctx);
      if (facts === undefined) return;
      const nested = Object.entries(facts).filter(([, v]) => !['string', 'number', 'boolean'].includes(typeof v));
      check(nested.length === 0, `facts ${nested.map(([k]) => k).join(', ')} are not flat`);
      assertFacts(h.name, facts);
    },
  },
  {
    name: 'refuses a forged proof with 401 and an auth code',
    async run(h) {
      const err = await refusal(h.method.verify(await h.forged(), h.ctx));
      check(err.status === 401, `status ${err.status}`);
      check(err.code.startsWith('auth.'), `code ${err.code}`);
    },
  },
  {
    name: 'refuses malformed input with a 4xx HttpError',
    async run(h) {
      for (const input of [undefined, null, 'x', {}, { token: 42 }]) {
        const err = await refusal(h.method.verify(input, h.ctx));
        check(err.status >= 400 && err.status < 500, `status ${err.status} for ${JSON.stringify(input)}`);
      }
    },
  },
  {
    name: 'a single-use proof fails the second time',
    async run(h) {
      if (!h.supports('single-use')) return;
      const proof = await h.proof(0);
      await h.method.verify(proof, h.ctx);
      const err = await refusal(h.method.verify(proof, h.ctx));
      check(err.status === 401 || err.status === 410, `status ${err.status}`);
    },
  },
  {
    name: 'gives one identity whether the tenant knows the person or not',
    async run(h) {
      const asked: string[] = [];
      const as = (known: boolean): MethodContext => ({
        ...h.ctx,
        async knownIdentity(provider) {
          asked.push(provider);
          return known;
        },
      });
      const a = await h.method.verify(await h.proof(0), as(false));
      const b = await h.method.verify(await h.proof(0), as(true));
      check(a.provider === b.provider && a.subject === b.subject, `${a.provider}/${a.subject} differs from ${b.provider}/${b.subject}`);
      check(asked.every((p) => p === a.provider), `asked for the provider ${asked.join(', ')}`);
    },
  },
  {
    name: 'ends both proofs of one message when one is used',
    async run(h) {
      if (h.pair === undefined) return;
      for (const [used, ended] of [[0, 1], [1, 0]] as const) {
        const pair = await h.pair();
        await h.method.verify(pair[used], h.ctx);
        const err = await refusal(h.method.verify(pair[ended], h.ctx));
        check(err.status === 401 || err.status === 410, `status ${err.status}`);
      }
    },
  },
  {
    name: 'start works only with the start capability',
    async run(h) {
      if (!h.supports('start')) {
        const err = await refusal(h.method.start(h.startInput ?? {}, h.ctx));
        check(err.code === 'auth.method.unsupported', `code ${err.code}`);
        return;
      }
      const r = await h.method.start(h.startInput ?? {}, h.ctx);
      check(r.sent === true || typeof r.redirect === 'string', 'start gave neither sent nor redirect');
      if (h.supports('redirect')) check(typeof r.redirect === 'string' && r.carry !== undefined, 'a redirect method gave no redirect and carry');
    },
  },
], {
  casesFile: moduleFixture(import.meta.url, 'contract/method.cases.json'),
});
