import type { Driver } from '@launchwrighthq/kernel';

/** The version of the registry driver interface. A breaking change bumps it. */
export const REGISTRY_SPEC_VERSION = '1';

/**
 * Capabilities of a registry driver.
 * - `live`: liveDigests() lists the digests that a running deployment pins, so a prune keeps them.
 * - `gc`: collectGarbage() frees the bytes of deleted manifests. A registry without it frees them itself.
 */
export const REGISTRY_CAPABILITIES = ['live', 'gc'] as const;
export type RegistryCapability = (typeof REGISTRY_CAPABILITIES)[number];

/** One layer of an image, for the size of a prune. */
export interface Blob {
  digest: string;
  bytes: number;
}

/** One image manifest in a repository, as the registry reports it. */
export interface Manifest {
  /** The id that remove() needs: the package version id on ghcr.io, the digest elsewhere. */
  id: string;
  digest: string;
  tags: string[];
  /** ISO 8601, as the registry reports it. An empty or unreadable value is kept by every prune. */
  updatedAt: string;
  /** The size of the manifest with its layers, when the registry reports it. */
  bytes?: number;
  /** Its layers, when the registry reports them. */
  blobs?: Blob[];
}

/**
 * A container registry. list() reads the manifests of one repository,
 * remove() deletes one manifest. A missing repository throws `ci.registry.not-found`. Errors are
 * LaunchwrightError `ci.registry.*` and never hold a credential.
 */
export interface RegistryDriver extends Driver {
  list(repository: string): Promise<Manifest[]>;
  remove(repository: string, manifest: Manifest): Promise<void>;
  /** The digests that running deployments pin. Capability `live`. */
  liveDigests?(): Promise<Set<string>>;
  /** Frees the bytes of deleted manifests. Capability `gc`. */
  collectGarbage?(): Promise<string>;
}
