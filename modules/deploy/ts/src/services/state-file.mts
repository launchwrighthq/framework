// The facts of a Terraform state file that the mirrors compare. No function here returns or prints the body.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import type { StateVersion } from '../drivers/tfstate/contract.mts';

/** The facts of one state version. */
export interface StateFacts {
  lineage: string;
  serial: number;
  /** The number of entries of `resources`. */
  resources: number;
  /** The sha256 of the state bytes, in hex. */
  sha256: string;
}

const decoder = new TextDecoder('utf-8', { fatal: true });

/**
 * The text of a state. The error has no cause: the message of a decode or JSON error can quote
 * a part of the body, and the body holds secrets.
 */
export function stateText(bytes: Uint8Array): string {
  try {
    return decoder.decode(bytes);
  } catch {
    throw new LaunchwrightError('deploy.state.parse', 'The Terraform state is not valid UTF-8', { context: { bytes: bytes.byteLength } });
  }
}

function parseJson(text: string, bytes: number): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new LaunchwrightError('deploy.state.parse', 'The Terraform state is not valid JSON', { context: { bytes } });
  }
}

/** The lineage, serial, resource count and sha256 of a state. A bad state throws `deploy.state.parse`. */
export function parseState(bytes: Uint8Array): StateFacts {
  const doc = parseJson(stateText(bytes), bytes.byteLength);
  const { lineage, serial, resources } = (typeof doc === 'object' && doc !== null ? doc : {}) as Record<string, unknown>;
  if (typeof lineage !== 'string' || lineage === '' || typeof serial !== 'number' || !Number.isInteger(serial) || serial < 0) {
    throw new LaunchwrightError('deploy.state.parse', 'The Terraform state has no lineage or no serial', { context: { bytes: bytes.byteLength } });
  }
  if (resources !== undefined && !Array.isArray(resources)) {
    throw new LaunchwrightError('deploy.state.parse', 'The resources of the Terraform state are not a list', { context: { bytes: bytes.byteLength } });
  }
  return { lineage, serial, resources: resources?.length ?? 0, sha256: sha256(bytes) };
}

/**
 * True for the answer of `terraform state pull` on a store that holds no state yet: an empty
 * output, or a state with an empty lineage and serial 0, which Terraform 1.15 prints for an S3
 * backend with no object.
 */
export function isNoState(text: string): boolean {
  if (text.trim() === '') return true;
  const doc = parseJson(text, text.length);
  if (typeof doc !== 'object' || doc === null) return false;
  const { lineage, serial, resources } = doc as Record<string, unknown>;
  return lineage === '' && serial === 0 && (resources === undefined || (Array.isArray(resources) && resources.length === 0));
}

/** Refuses a whole number past 2^53: JSON.parse rounds it, and the edited state would hold another value. */
function exactNumber(_key: string, value: unknown): unknown {
  if (typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value)) {
    throw new LaunchwrightError('deploy.state.parse', 'The Terraform state holds a whole number past 2^53, which a serial change would round');
  }
  return value;
}

/**
 * The state with `serial` as its serial, with its lineage and every other field as before. Terraform
 * writes a state as JSON with an indent of 2, and so does this function.
 */
export function withSerial(bytes: Uint8Array, serial: number): Uint8Array {
  // parseState throws first for a body that is no state, so the parse below only meets a valid state.
  parseState(bytes);
  const doc = JSON.parse(stateText(bytes), exactNumber) as Record<string, unknown>;
  return new TextEncoder().encode(`${JSON.stringify({ ...doc, serial }, null, 2)}\n`);
}

/**
 * Whether a mirror holds a state already. `present` when `same`, the copy of the same serial, has
 * the same sha256. Another lineage of `newest` throws `deploy.state.lineage`, and another sha256 of
 * `same` throws `deploy.state.diverged`.
 */
export function copyStatus(mirror: string, root: string, facts: StateFacts, newest: StateVersion | undefined, same: StateVersion | undefined): 'present' | 'absent' {
  const context = { mirror, root, serial: facts.serial };
  if (newest !== undefined && newest.lineage !== facts.lineage) {
    throw new LaunchwrightError(
      'deploy.state.lineage',
      `Mirror ${mirror} holds root ${root} with another lineage, so it holds the state of another root or of a new start. Nothing was written to it.`,
      { context: { ...context, mirrorSerial: newest.serial } },
    );
  }
  if (same === undefined) return 'absent';
  if (same.sha256 === facts.sha256) return 'present';
  throw new LaunchwrightError(
    'deploy.state.diverged',
    `Mirror ${mirror} holds serial ${facts.serial} of root ${root} with other content. Nothing was written to it. Compare the stores with lw deploy state status.`,
    { context },
  );
}
