import type { LabDeviceInfo } from '../types.mts';

/** The height of the Telegram Mini App header bar, in CSS pixels of the device. */
export const TELEGRAM_BAR_PX = 56;

/** The scale that fits a device viewport in a box, never above 1. */
export function fitScale(device: Pick<LabDeviceInfo, 'width' | 'height'>, box: { width: number; height: number }): number {
  return Math.min(1, box.width / device.width, box.height / device.height);
}

/** The viewport height of the page in the frame: the device height less the Mini App bar on Telegram. */
export function viewportHeight(device: LabDeviceInfo, platform: string): number {
  return platform === 'telegram' ? device.height - TELEGRAM_BAR_PX : device.height;
}

/** A device name for a caption: `phone` gives "Phone". */
export function deviceLabel(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}
