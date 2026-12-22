/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, defineStory, json, select, type Story, text } from '../../../stories/index.mts';
import { DeviceToggle, type DeviceToggleProps } from '../device-toggle.tsx';
import { controlled } from './panel.mts';

function DeviceToggleStory(props: DeviceToggleProps): JSX.Element {
  const [device, change] = controlled(
    () => props.device,
    (next) => props.onDevice(next),
  );
  return <DeviceToggle {...props} device={device()} onDevice={change} />;
}

export const deviceToggleStories: Story[] = [
  defineStory<unknown>({
    id: 'device-toggle',
    group: 'Content',
    component: DeviceToggle,
    render: DeviceToggleStory,
    about: 'Icon buttons of which one is pressed: the device that a preview shows. The arrow keys, Home and End pick too.',
    controls: {
      device: select(['phone', 'tablet', 'desktop'], 'phone', { type: 'Viewport', about: 'The pressed device.' }),
      devices: json(['phone', 'tablet', 'desktop'], { type: 'Viewport[]', about: 'The devices to offer.' }),
      label: text('Device', { about: 'The name of the group for assistive technology.' }),
      onDevice: action('onDevice', { about: 'Called with the picked device.' }),
    },
    presets: { desktop: { device: 'desktop' }, 'two devices': { devices: ['phone', 'desktop'] } },
  }),
];
