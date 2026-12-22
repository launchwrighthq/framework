import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const tsx = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

/** The shell words that run `lw` of this checkout from its source, for a test that needs a real child process. */
export const SOURCE_LW = `'${process.execPath}' --import '${tsx}' '${fileURLToPath(new URL('../../src/bin.mts', import.meta.url))}'`;
