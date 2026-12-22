/** @jsxImportSource react */
import { type KeyboardEvent, type ReactNode, useRef } from 'react';
import Monitor from 'lucide-react/icons/monitor';
import Smartphone from 'lucide-react/icons/smartphone';
import Tablet from 'lucide-react/icons/tablet';
import { type Viewport, VIEWPORTS } from '../../services/facts.mts';
import { rovingIndex } from '../../services/keys.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/device-toggle.css';

const ICONS = { phone: Smartphone, tablet: Tablet, desktop: Monitor } as const;
const NAMES: Readonly<Record<Viewport, string>> = { phone: 'Phone', tablet: 'Tablet', desktop: 'Desktop' };

export interface DeviceToggleProps {
  device: Viewport;
  onDevice: (device: Viewport) => void;
  /** The devices to offer. Default: phone, tablet and desktop. */
  devices?: readonly Viewport[] | undefined;
  /** The name of the group for assistive technology. Default `Device`. */
  label?: string | undefined;
  /** The name of each button. Default: `Phone`, `Tablet` and `Desktop`. */
  names?: Readonly<Record<Viewport, string>> | undefined;
  className?: string | undefined;
}

/** Icon buttons of which one is pressed: the device that a preview shows. The arrow keys, Home and End pick too. */
export function DeviceToggle({ device, onDevice, devices, label, names, className }: DeviceToggleProps): ReactNode {
  const k = useKitClass('device-toggle');
  const root = useRef<HTMLDivElement>(null);
  const offered = devices ?? VIEWPORTS;
  const onKeyDown = (event: KeyboardEvent): void => {
    const next = rovingIndex(event.key, offered.indexOf(device), offered.length, () => false);
    const picked = next === null ? undefined : offered[next];
    if (next === null || picked === undefined) return;
    event.preventDefault();
    (root.current?.children[next] as HTMLElement | undefined)?.focus();
    if (picked !== device) onDevice(picked);
  };
  return (
    <div ref={root} role="group" aria-label={label ?? 'Device'} className={cx(k('root'), className)} onKeyDown={onKeyDown}>
      {offered.map((item) => {
        const Icon = ICONS[item];
        const name = (names ?? NAMES)[item];
        return (
          <button key={item} type="button" className={k('item')} aria-label={name} title={name} aria-pressed={item === device ? 'true' : 'false'} onClick={() => onDevice(item)}>
            <Icon aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
