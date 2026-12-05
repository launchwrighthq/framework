import { type Container, CONFIG, devStamp, type Stamp } from '@launchwrighthq/kernel';

/** The stamp fields that a log driver or an error tracker sends. */
export type DriverStamp = Pick<Stamp, 'version' | 'release'>;

/** The driver option `stamp`. The managers pass config section `stamp`. */
export interface StampOption {
  stamp?: DriverStamp;
}

/** The stamp of a driver option. Without one, a driver built outside an app gets `devStamp()`. */
export function stampOf(opts: StampOption): DriverStamp {
  const { version, release } = opts.stamp ?? devStamp();
  return { version, release };
}

/** Config section `stamp` of the app. The kernel always validates it. */
export function appStamp(c: Container): DriverStamp {
  return c.get(CONFIG).section<Stamp>('stamp');
}
