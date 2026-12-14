// A FakeRegistry that also builds an image into the local image store without a push, for an image check.
import type { BuildRequest } from '../../src/services/registry.mts';
import { FakeRegistry } from '../../src/testing/fake-registry.mts';

/** A registry in memory whose `load` adds `load <ref>` to `calls` and puts nothing in `images`. */
export class LoadingRegistry extends FakeRegistry {
  async load(req: BuildRequest, onLine: (line: string) => void): Promise<void> {
    this.calls.push(`load ${req.ref}`);
    onLine(`loaded ${req.ref}`);
  }
}
