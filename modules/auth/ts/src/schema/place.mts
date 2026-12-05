// The place of a request: the type that sessions, devices, trusted browsers and events share.

/** Where a session, a device report or an event came from. No field is required. */
export interface Place {
  ip?: string;
  /** An ISO 3166 code from a trusted proxy header, for example `DE`. */
  country?: string;
  /** A city name from a trusted proxy header. */
  city?: string;
  /** A region name or code from a trusted proxy header. */
  region?: string;
  /** An IANA time zone from a trusted proxy header, for example `Europe/Berlin`. */
  timezone?: string;
  /** True when the trusted proxy marks the address as Tor (country `T1`). */
  tor?: boolean;
  /** A short label such as `Chrome on macOS`. */
  device?: string;
  /** The `User-Agent` header, cut to 256 characters. */
  userAgent?: string;
}
