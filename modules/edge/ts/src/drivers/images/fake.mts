import { FakeStateDriver } from '../../services/fake.mts';
import { type ImageOptions, type ImagesDriver, type ImagesSettings, queryImageUrl } from './contract.mts';

/** The `images` fake: the query form of the URL. */
export class FakeImagesDriver extends FakeStateDriver<ImagesSettings> implements ImagesDriver {
  constructor(_cfg: Record<string, unknown> = {}) {
    super('images');
  }

  url(src: string, opts: ImageOptions): string {
    return queryImageUrl(src, opts, (f) => f);
  }
}
