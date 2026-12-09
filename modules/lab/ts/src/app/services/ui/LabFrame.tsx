import type { ReactNode } from 'react';
import type { LabDeviceInfo } from '../types.mts';
import { deviceLabel, fitScale, viewportHeight } from './fit.mts';
import { TelegramBar } from './TelegramBar.tsx';

export interface LabFrameProps {
  /** The live frame page, or the shot image when `shot` is true. */
  src: string;
  device: LabDeviceInfo;
  platform: string;
  theme: string;
  /** The name of the frame for assistive technology, and the title of the Mini App bar. */
  title: string;
  /** The room for the frame, in CSS pixels. */
  box: { width: number; height: number };
  shot?: boolean;
  /** Gets the states that the live frame names on its `<html>` in `data-lab-states`, after each load. */
  onStates?: ((states: string[]) => void) | undefined;
}

/** The `data-lab-states` of a loaded frame. A frame of another origin, or one that names no states, gives undefined. */
export function frameStates(frame: HTMLIFrameElement): string[] | undefined {
  const value = frame.contentDocument?.documentElement.dataset.labStates;
  if (value === undefined) return undefined;
  const states: unknown = JSON.parse(value);
  if (!Array.isArray(states) || !states.every((s) => typeof s === 'string')) throw new Error(`The frame ${frame.src} has data-lab-states that is not a list of names: ${value}`);
  return states;
}

/**
 * One device: an iframe at the real viewport of the device, scaled to fit the box. Under it, the
 * device name, the size and an "open alone" link. On Telegram the frame draws the Mini App bar.
 */
export function LabFrame({ src, device, platform, theme, title, box, shot, onStates }: LabFrameProps): ReactNode {
  const scale = fitScale(device, box);
  const height = viewportHeight(device, platform);
  return (
    <figure className="lab-frame">
      <div className="lab-frame-box" style={{ width: device.width * scale, height: device.height * scale }}>
        <div className={`lab-frame-device lab-frame-device--${theme}`} style={{ width: device.width, height: device.height, transform: `scale(${scale})` }}>
          {platform === 'telegram' ? <TelegramBar title={title} theme={theme} /> : null}
          {shot ? (
            <img src={src} width={device.width} height={height} alt={`Shot of ${title}`} />
          ) : (
            <iframe
              src={src}
              title={title}
              width={device.width}
              height={height}
              loading="lazy"
              onLoad={(e) => {
                const states = frameStates(e.currentTarget);
                if (states) onStates?.(states);
              }}
            />
          )}
        </div>
      </div>
      <figcaption className="lab-frame-caption">
        <span>{`${deviceLabel(device.name)}, ${platform}`}</span>
        <span className="lab-muted">{`${device.width} x ${device.height}`}</span>
        <a href={src} target="_blank" rel="noreferrer">
          open alone
        </a>
      </figcaption>
    </figure>
  );
}
