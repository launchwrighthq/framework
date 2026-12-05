import { appDir, type ResolvedApp, z } from '@launchwrighthq/kernel';

/**
 * A folder of derived files, relative to the project root, or `false` for none. `{slug}` names the
 * brand, and `{app:<name>}` the folder of app `<name>`.
 */
const target = z.union([z.literal(false), z.string().min(1)]);

/**
 * Config section `brand`.
 * - `dir`: the master folders `<dir>/<slug>/`, relative to the project root.
 * - `default`: the brand that writes an output folder without `{slug}`. Default: the only brand.
 * - `publicPath`: the URL path of the `web` folder, for the icon URLs of the web manifest.
 * - `outputs.<group>`: where `lw brand build` writes each group of derived files. A folder
 *   without `{slug}` holds one brand (the default one); a folder with `{slug}` holds each brand.
 * - `docs`: the brand book folder `<docs>/<slug>.md`.
 */
export const brandConfig = z.strictObject({
  dir: z.string().min(1).default('brand'),
  default: z.string().min(1).optional(),
  publicPath: z.string().startsWith('/').default('/'),
  outputs: z
    .strictObject({
      /** Favicons, app and maskable icons, the web manifest and the runtime brand.json. */
      web: target.default('{app:client}/public'),
      /** `brand-splash.css` and the splash art. */
      splash: target.default('{app:client}/src/derived'),
      /** The og base card, SVG and PNG. */
      og: target.default('{app:api}/src/derived/brand/{slug}'),
      /** The email header PNG. */
      email: target.default('{app:api}/src/derived/brand/{slug}'),
      /** The BotFather uploads and texts. An operator uploads them, so they sit beside the masters. */
      telegram: target.default('brand/{slug}/telegram/out'),
      /** Copies of the brand faces, for a renderer. */
      fonts: target.default(false),
    })
    .prefault({}),
  docs: z.string().min(1).default('docs/brand'),
});
export type BrandConfig = z.infer<typeof brandConfig>;
export type OutputGroup = keyof BrandConfig['outputs'];

/** `cfg` with the `{app:<name>}` of each output folder replaced by the folder of that app. */
export function withAppDirs(cfg: BrandConfig, apps: ResolvedApp[]): BrandConfig {
  const outputs = Object.fromEntries(Object.entries(cfg.outputs).map(([k, v]) => [k, v === false ? v : appDir(v, apps)]));
  return { ...cfg, outputs: outputs as BrandConfig['outputs'] };
}
