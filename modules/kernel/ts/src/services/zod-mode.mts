// In a page, zod builds no schema parser with `Function`. The document policy of `documentCsp`
// has no 'unsafe-eval', and the first object schema of zod probes `Function` once: the browser
// then sends a policy violation on each page load. The kernel entry imports this module first, and
// a browser file that builds a schema outside the kernel imports `@launchwrighthq/kernel/zod-mode`.
// A file that a browser bundle loads takes `z` from here, so the mode is set before its schema.
import { z } from 'zod';

if ('document' in globalThis) z.config({ jitless: true });

export { z };
