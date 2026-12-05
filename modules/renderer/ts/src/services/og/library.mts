// The og:image template library and its font.
import { fileURLToPath } from 'node:url';
import type { FontSpec } from '../fonts.mts';
import type { Template } from '../template.mts';
import { ogPricing, ogProduct } from './commerce.mts';
import { ogEvent, ogProfile, ogStats } from './community.mts';
import { ogArticle, ogPage, ogQuote } from './editorial.mts';

/** The family of the built-in font: Noto Sans, Noto Sans Arabic UI and Noto Sans Hebrew in one face (OFL 1.1). */
export const OG_FONT_FAMILY = 'Launchwright Sans';

/** The scripts that the built-in font draws. */
export const OG_FONT_SCRIPTS = ['latin', 'cyrillic', 'greek', 'arabic', 'hebrew'] as const;

const fontFile = (name: string): string => fileURLToPath(new URL(`../../../fonts/${name}`, import.meta.url));

/** The built-in font, regular and bold. Config `renderer.builtinFont` registers it after `renderer.fonts`. */
export const OG_FONTS: readonly FontSpec[] = [
  { family: OG_FONT_FAMILY, path: fontFile('LaunchwrightSans-Regular.ttf'), scripts: OG_FONT_SCRIPTS, weight: 400 },
  { family: OG_FONT_FAMILY, path: fontFile('LaunchwrightSans-Bold.ttf'), scripts: OG_FONT_SCRIPTS, weight: 700 },
];

/** Every template of the library, with the `.wide` (1600x900) variants. Register them with `renderer.register(...OG_TEMPLATES)`. */
export const OG_TEMPLATES: readonly Template<any>[] = [...ogPage, ...ogArticle, ...ogQuote, ...ogProduct, ...ogPricing, ...ogProfile, ...ogEvent, ...ogStats];
