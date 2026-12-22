// The state machine of the image: the fall from the sized candidates to the source and then to the
// fallback, and the choice between a crop and a blur fill.
import { KitMachine } from './machine.mts';

/** `auto` crops art that nearly fits its frame, and shows other art whole over a blurred copy. */
export type ImageFit = 'cover' | 'contain' | 'blur' | 'auto';

/** How far the ratio of the art may differ from the frame before `auto` shows it whole. 1.5 crops a third at most. */
export const MAX_CROP = 1.5;

/** How art of the natural size `width` by `height` shows in a frame of the ratio `frame`. */
export function fitFor(width: number, height: number, frame: number): 'cover' | 'blur' {
  const art = width / height;
  if (!Number.isFinite(art) || art <= 0) return 'cover';
  return Math.max(art / frame, frame / art) <= MAX_CROP ? 'cover' : 'blur';
}

export interface ImageMachineProps {
  src: string | null | undefined;
  srcSet?: string | undefined;
  fit?: ImageFit | undefined;
}

/** What the machine reads of an image element. */
export type LoadedImage = Pick<HTMLImageElement, 'complete' | 'naturalWidth' | 'naturalHeight' | 'clientWidth' | 'clientHeight'>;

interface ImageState {
  /** The source that did not load. */
  failed: string | undefined;
  /** The source whose sized candidates did not load. */
  plain: string | undefined;
  /** The fit that `auto` chose for a source. */
  measured: { src: string; fit: 'cover' | 'blur' } | undefined;
}

/** Every fact names its source, so a new source starts clean with no reset. */
export class ImageMachine extends KitMachine<ImageState> {
  constructor(private readonly props: () => ImageMachineProps) {
    super({ failed: undefined, plain: undefined, measured: undefined });
  }

  /** The source to draw, or null for the fallback. */
  source(): string | null {
    const { src } = this.props();
    return src && src !== this.state().failed ? src : null;
  }

  candidates(): string | undefined {
    const { src, srcSet } = this.props();
    return srcSet && src !== this.state().plain ? srcSet : undefined;
  }

  fit(): 'cover' | 'contain' | 'blur' {
    const { src, fit } = this.props();
    if (fit !== 'auto') return fit ?? 'cover';
    const { measured } = this.state();
    return measured !== undefined && measured.src === src ? measured.fit : 'cover';
  }

  /** The sized candidates fail first, then the source itself. */
  readonly error = (): void => {
    const { src } = this.props();
    if (!src) return;
    this.set(this.candidates() === undefined ? { failed: src } : { plain: src });
  };

  load(image: LoadedImage): void {
    const { src, fit } = this.props();
    if (!src || fit !== 'auto' || image.clientHeight === 0) return;
    this.set({ measured: { src, fit: fitFor(image.naturalWidth, image.naturalHeight, image.clientWidth / image.clientHeight) } });
  }

  /** Reads an image of a server page, which can load or fail before the component listens. */
  check(image: LoadedImage | null | undefined): void {
    if (!image?.complete) return;
    if (image.naturalWidth === 0) this.error();
    else this.load(image);
  }
}
