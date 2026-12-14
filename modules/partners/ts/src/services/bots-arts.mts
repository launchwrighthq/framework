// The brand arts of the product: the pictures that a partner may pick as the welcome art of a bot.
// The product fills the registry in its provider; the bot request form offers them in order as
// "Brand art 1" to "Brand art n", and a request names one by its key.
import { LaunchwrightError, token } from '@launchwrighthq/kernel';
import { type Named, NamedRegistry } from '@launchwrighthq/referrals';

export interface BrandArt {
  /** 1 to 200 of a-z, 0-9, `-` and `_`. The welcome art `{ kind: 'brand', key }` names it. */
  readonly key: string;
  /** The words of the art for an operator, such as "Night sky". */
  readonly title: string;
  /** An https address of the picture. */
  readonly imageUrl: string;
}

const KEY = /^[a-z0-9][a-z0-9_-]{0,199}$/;

export class BrandArtRegistry {
  private readonly named = new NamedRegistry<BrandArt & Named>('brand_art', 'partners');

  /** Adds an art. A known key throws `partners.brand_art.duplicate`; a bad key or address throws `partners.brand_art.invalid`. */
  register(art: BrandArt): this {
    if (!KEY.test(art.key) || !art.imageUrl.startsWith('https://') || art.title.trim() === '') {
      throw new LaunchwrightError('partners.brand_art.invalid', `Brand art "${art.key}" needs a key of a-z, 0-9, - and _, a title and an https image address.`, { context: { key: art.key } });
    }
    this.named.register({ ...art, name: art.key });
    return this;
  }

  has(key: string): boolean {
    return this.named.has(key);
  }

  /** The arts in the order of registration. */
  list(): BrandArt[] {
    return this.named.list().map(({ key, title, imageUrl }) => ({ key, title, imageUrl }));
  }
}

/** The brand arts of the app. `registerBots` binds an empty registry; the product adds its arts. */
export const PARTNER_BRAND_ARTS = token<BrandArtRegistry>('partners.brand-arts');
