import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The module root: modules/brand. */
const MODULE = join(import.meta.dirname, '..', '..', '..');

export const FIXTURES = join(MODULE, 'fixtures');
/** The template face: Noto Sans, Basic Latin, under the SIL Open Font License (`OFL.txt` beside it). */
export const FONT_FILE = join(MODULE, 'ts/templates/fonts/NotoSans-Subset.ttf');
export const FONT = readFileSync(FONT_FILE);
/** The lw-brand skill folder. */
export const SKILL_DIR = join(MODULE, 'harness/skills/lw-brand');
/** Brand folders in the form `tenancy` read before the schema moved here: `good/` and `bad/`. */
export const LEGACY_BRANDS = join(MODULE, 'fixtures/legacy');
