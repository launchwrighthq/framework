// The surface groups and the OS rows of the Devices card. The server figures and the card
// placeholder both read them, so this file imports nothing and loads in the browser.
export const DEVICE_GROUPS = ['telegram', 'pwa', 'web'] as const;
export type DeviceGroup = (typeof DEVICE_GROUPS)[number];
/** The OS rows of each group, in the order of the card. */
export const DEVICE_ROWS: Record<DeviceGroup, readonly string[]> = {
  telegram: ['ios', 'android', 'desktop', 'web', 'other'],
  pwa: ['ios', 'android', 'desktop', 'other'],
  web: ['desktop', 'android', 'ios', 'other'],
};
