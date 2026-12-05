import { fileURLToPath } from 'node:url';

/** The brand fixture folders. */
export const GOOD_BRANDS = fileURLToPath(new URL('../../../fixtures/brands/good', import.meta.url));
export const BAD_BRANDS = fileURLToPath(new URL('../../../fixtures/brands/bad', import.meta.url));
