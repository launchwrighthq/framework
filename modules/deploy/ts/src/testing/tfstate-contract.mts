import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { type BackendBlock, type StateRef, TFSTATE_SPEC_VERSION, type TfStateDriver } from '../drivers/tfstate/contract.mts';
import { terraformVersionOk } from '../services/tfstate-override.mts';
import { SECRET_MARK } from './contract.mts';

/** The root that every contract case renders. */
export const CONTRACT_STATE_REF: StateRef = { project: 'acme', environment: 'production', root: 'app' };

/** A run env that gives each key that `requires` names a value with the secret mark, and records each read. */
function markedEnv(keys: string[]): { env: Readonly<Record<string, string>>; reads: Set<string> } {
  const reads = new Set<string>();
  const values = Object.fromEntries(keys.map((k, i) => [k, `${SECRET_MARK}-${i}`]));
  const env = new Proxy(values, {
    get(target, prop) {
      if (typeof prop === 'string') reads.add(prop);
      return Reflect.get(target, prop) as unknown;
    },
  });
  return { env, reads };
}

function thrown(fn: () => unknown): LaunchwrightError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(LaunchwrightError);
    return err as LaunchwrightError;
  }
  throw new Error('the call did not throw');
}

/** The Terraform state driver contract. `expected` is the block of the driver for `CONTRACT_STATE_REF`. */
export function tfstateContract(opts: { expected: BackendBlock }) {
  const ref = CONTRACT_STATE_REF;
  return defineContract<TfStateDriver>(
    'deploy.tfstate',
    TFSTATE_SPEC_VERSION,
    [
      {
        name: 'block of the contract root equals the fixture of the driver',
        run(d) {
          expect(d.block(ref)).toEqual(opts.expected);
        },
      },
      {
        name: 'block holds no value that secretSettings reads',
        run(d) {
          const { env } = markedEnv(d.requires());
          const secrets = Object.values(d.secretSettings(env));
          const text = JSON.stringify(d.block(ref));
          expect(text).not.toContain(SECRET_MARK);
          for (const s of secrets) expect(text).not.toContain(s);
        },
      },
      {
        name: 'requires names every env key that secretSettings reads',
        run(d) {
          const required = d.requires();
          const { env, reads } = markedEnv(required);
          d.secretSettings(env);
          expect([...reads].filter((k) => !required.includes(k))).toEqual([]);
        },
      },
      {
        name: 'a missing env key throws deploy.state.env with the driver and the key, and no value',
        run(d) {
          const required = d.requires();
          const { env, reads } = markedEnv(required);
          d.secretSettings(env);
          for (const key of reads) {
            const { env: partial } = markedEnv(required.filter((k) => k !== key));
            const err = thrown(() => d.secretSettings(partial));
            expect(err.code).toBe('deploy.state.env');
            expect(err.context).toMatchObject({ driver: d.name, key });
            expect(JSON.stringify({ message: err.message, context: err.context })).not.toContain(SECRET_MARK);
          }
        },
      },
      {
        name: 'each warning names the root of the ref',
        run(d) {
          for (const line of d.warnings(ref)) expect(line.startsWith(`state ${ref.root}: `)).toBe(true);
        },
      },
      {
        name: 'a lock file lock needs Terraform 1.10 or later',
        run(d) {
          expect(['lockfile', 'dynamodb', 'service', 'file', 'none']).toContain(d.lock());
          if (d.lock() !== 'lockfile') return;
          const min = d.minTerraform();
          expect(min).toBeDefined();
          expect(terraformVersionOk(min as string, '1.10.0')).toBe(true);
        },
      },
    ],
    { casesFile: moduleFixture(import.meta.url, 'contract/tfstate.cases.json') },
  );
}
