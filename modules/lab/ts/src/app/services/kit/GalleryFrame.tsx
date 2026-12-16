import { type ReactNode, useEffect, useRef, useState } from 'react';
import { isFrameMessage, type KitApp, kitGalleryUrl } from '../../../services/kit-protocol.mts';

/** The height before the frame reports its own, in CSS pixels. */
const FIRST_HEIGHT = 220;

export interface GalleryFrameProps {
  app: KitApp;
  /** `group:<name>` or `story:<id>`. */
  gallery: string;
  title: string;
  view: { platform: string; theme: string; locale: string };
}

/** A gallery of live tiles in one frame. The frame reports its height, so the page scrolls, never the frame. */
export function GalleryFrame({ app, gallery, title, view }: GalleryFrameProps): ReactNode {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(FIRST_HEIGHT);
  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>): void => {
      if (event.source !== frame.current?.contentWindow || !isFrameMessage(event.data) || event.data.type !== 'height') return;
      setHeight(event.data.px);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  return <iframe ref={frame} className="kit-gallery" title={title} src={kitGalleryUrl(app, view, gallery)} style={{ height }} loading="lazy" />;
}
