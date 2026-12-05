// The new-device alert: `auth` emits `auth.device_new` when a known user signs in
// on a device that the user did not have, and notify sends type `auth.new-device`. A new user's
// first device sends nothing: `auth` emits no event for it, and the listener checks it again.
import { z } from '@launchwrighthq/kernel';
import type { Rendered } from '../drivers/channel/contract.mts';
import { type AnyNotification, defineNotification, type RenderContext } from './catalog.mts';

/** The type that the alert sends. */
export const NEW_DEVICE_TYPE = 'auth.new-device';

const payload = z.object({
  deviceId: z.string(),
  /** A short label of the device, for example `Chrome on macOS`. */
  device: z.string().nullable(),
  city: z.string().nullable(),
  country: z.string().nullable(),
  ip: z.string().nullable(),
});
export type NewDevicePayload = z.infer<typeof payload>;

/** The default message. A project replaces the definition through `alerts.newDevice.enabled: false` and its own type. */
function render(p: NewDevicePayload, ctx: RenderContext): Rendered {
  const where = [p.city, p.country].filter((v): v is string => v !== null && v !== '').join(', ');
  const what = p.device ?? 'a new device';
  const text = `Your account was used on ${what}${where === '' ? '' : ` in ${where}`}. If it was not you, open your devices and forget it.`;
  return { title: 'New sign-in', text, action: { label: 'Review devices', url: ctx.track('/account/devices') }, data: { deviceId: p.deviceId } };
}

/** The definition of `auth.new-device` on `channels` (config `notify.alerts.newDevice.channels`). It is urgent, so a quiet window does not hold it. */
export function newDeviceNotification(channels: readonly string[]): AnyNotification {
  return defineNotification<NewDevicePayload>({
    type: NEW_DEVICE_TYPE,
    schema: payload,
    channels: Object.fromEntries(channels.map((c) => [c, render])),
    defaults: {},
    digestible: false,
    urgent: true,
    dedupSubject: (p) => p.deviceId,
  });
}
