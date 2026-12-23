// Writes the store tarballs that the release install tests serve, into the two folders that every
// checkout of this host shares. The devbox setup runs it after the lockfile install.
import { HOST_RUNTIME_STORE, HOST_STORE_CACHE, warmStore } from './registry.mjs';

for (const [cacheDir, runtimeOnly] of [[HOST_STORE_CACHE, false], [HOST_RUNTIME_STORE, true]]) {
  const count = await warmStore({ cacheDir, runtimeOnly });
  console.log(`warm-stores: ${count} store packages in ${cacheDir}`);
}
