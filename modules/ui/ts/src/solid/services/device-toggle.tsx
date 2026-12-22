/** @jsxImportSource solid-js */
import { For, type JSX } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import Monitor from 'lucide-solid/icons/monitor';
import Smartphone from 'lucide-solid/icons/smartphone';
import Tablet from 'lucide-solid/icons/tablet';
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
  class?: string | undefined;
}

/** Icon buttons of which one is pressed: the device that a preview shows. The arrow keys, Home and End pick too. */
export function DeviceToggle(props: DeviceToggleProps): JSX.Element {
  const k = useKitClass('device-toggle');
  let root: HTMLDivElement | undefined;
  const offered = (): readonly Viewport[] => props.devices ?? VIEWPORTS;
  const name = (item: Viewport): string => (props.names ?? NAMES)[item];
  const onKeyDown = (event: KeyboardEvent): void => {
    const next = rovingIndex(event.key, offered().indexOf(props.device), offered().length, () => false);
    const picked = next === null ? undefined : offered()[next];
    if (next === null || picked === undefined) return;
    event.preventDefault();
    (root?.children[next] as HTMLElement | undefined)?.focus();
    if (picked !== props.device) props.onDevice(picked);
  };
  return (
    <div ref={root} role="group" aria-label={props.label ?? 'Device'} class={cx(k('root'), props.class)} onKeyDown={onKeyDown}>
      <For each={offered()}>
        {(item) => (
          <button type="button" class={k('item')} aria-label={name(item)} title={name(item)} aria-pressed={item === props.device ? 'true' : 'false'} onClick={() => props.onDevice(item)}>
            <Dynamic component={ICONS[item]} aria-hidden="true" />
          </button>
        )}
      </For>
    </div>
  );
}
