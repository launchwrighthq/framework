// Writes the store tarballs that the release install test serves, into the folder that every
// checkout of this host shares. The devbox setup runs it after the lockfile install.
import { HOST_STORE_CACHE, warmStore } from './registry.mjs';

const count = await warmStore();
console.log(`warm-store: ${count} store packages in ${HOST_STORE_CACHE}`);
