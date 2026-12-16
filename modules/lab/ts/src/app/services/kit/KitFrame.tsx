import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import { type AppMessage, CANVAS_DEVICE, KIT_SOURCE, type KitApp, kitFrameUrl } from '../../../services/kit-protocol.mts';
import type { LabDeviceInfo } from '../types.mts';
import { deviceLabel, fitScale, viewportHeight } from '../ui/fit.mts';
import { TelegramBar } from '../ui/TelegramBar.tsx';

/** The height of the canvas preview, in CSS pixels. */
export const CANVAS_HEIGHT = 480;

export interface KitFrameProps {
  app: KitApp;
  story: string;
  title: string;
  props: Record<string, unknown>;
  /** `device`, `platform`, `theme`, `locale`. */
  view: { device: string; platform: string; theme: string; locale: string };
  devices: readonly LabDeviceInfo[];
  /** The room for a device frame, in CSS pixels. */
  box: { width: number; height: number };
}

/**
 * The live preview of one story. The frame loads once per story and view; a props change goes to
 * the frame as a message, so the frame keeps its state and focus.
 */
export function KitFrame({ app, story, title, props, view, devices, box }: KitFrameProps): ReactNode {
  const frame = useRef<HTMLIFrameElement>(null);
  const loaded = useRef(false);
  const latest = useRef(props);
  latest.current = props;
  const src = useMemo(
    () => kitFrameUrl(app, { platform: view.platform, theme: view.theme, locale: view.locale }, story, latest.current),
    [app, story, view.platform, view.theme, view.locale],
  );
  const post = (): void => {
    const message: AppMessage = { source: KIT_SOURCE, type: 'render', story, props: latest.current };
    frame.current?.contentWindow?.postMessage(message, window.location.origin);
  };

  useEffect(() => {
    loaded.current = false;
  }, [src]);
  useEffect(() => {
    if (loaded.current) post();
  });

  const onLoad = (): void => {
    loaded.current = true;
    post();
  };
  const device = devices.find((d) => d.name === view.device);
  if (view.device === CANVAS_DEVICE || device === undefined) {
    return (
      <figure className="kit-canvas" data-theme={view.theme}>
        <iframe ref={frame} src={src} title={`${title} preview`} style={{ width: '100%', height: CANVAS_HEIGHT }} onLoad={onLoad} />
      </figure>
    );
  }
  const scale = fitScale(device, box);
  return (
    <figure className="lab-frame">
      <div className="lab-frame-box" style={{ width: device.width * scale, height: device.height * scale }}>
        <div className={`lab-frame-device lab-frame-device--${view.theme}`} style={{ width: device.width, height: device.height, transform: `scale(${scale})` }}>
          {view.platform === 'telegram' ? <TelegramBar title={title} theme={view.theme} /> : null}
          <iframe ref={frame} src={src} title={`${title} preview`} width={device.width} height={viewportHeight(device, view.platform)} onLoad={onLoad} />
        </div>
      </div>
      <figcaption className="lab-frame-caption">
        <span>{`${deviceLabel(device.name)}, ${view.platform}`}</span>
        <a href={src} target="_blank" rel="noreferrer">
          Open alone
        </a>
      </figcaption>
    </figure>
  );
}
