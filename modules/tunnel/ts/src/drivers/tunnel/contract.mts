import type { Driver } from '@launchwrighthq/kernel';

/** The version of the `tunnel` driver kind's interface. A breaking change bumps it. */
export const TUNNEL_SPEC_VERSION = '2';

/**
 * Capabilities of a tunnel driver.
 * - `hostname`: `open()` accepts a fixed public hostname.
 * - `stable`: the URL stays the same across runs without a hostname.
 */
export const TUNNEL_CAPABILITIES = ['hostname', 'stable'] as const;
export type TunnelCapability = (typeof TUNNEL_CAPABILITIES)[number];

export interface TunnelOpenOptions {
  /** A fixed public hostname, such as `dev.example.com`. Needs the `hostname` capability. */
  hostname?: string;
  /** A label for the tunnel. `status()` gives it back. */
  name?: string;
  /**
   * The dev tailnet instance of the tunnel (`tailscale` only): a user-space `tailscaled` with its
   * state in `<root>/<instance>`. The driver starts it when none answers. The other drivers ignore it.
   */
  instance?: string;
  /** The `tailscaled` socket or named pipe of the tunnel (`tailscale` only). It wins over `instance`, and the driver starts no daemon for it. */
  socket?: string;
}

/** What the readiness check found: the pinned address, the HTTP status and the number of attempts. */
export interface TunnelReadiness {
  address: string;
  status: number;
  attempts: number;
}

/** One open tunnel. `close()` stops it. A second `close()` does nothing. */
export interface Tunnel {
  readonly url: string;
  /** The process id of the tool, or of the `tailscaled` that the driver started for an instance. */
  readonly pid?: number;
  /** The result of the readiness check. Undefined when the driver skips it or `readiness` is `off`. */
  readonly readiness?: TunnelReadiness;
  /**
   * Resolves when the tunnel ends: after `close()` or `closeAll()`, or when the tool exits by
   * itself. A caller that did not close the tunnel can open it again.
   */
  readonly closed: Promise<void>;
  close(): Promise<void>;
}

/** What `status()` gives for each open tunnel. */
export interface TunnelInfo {
  port: number;
  url: string;
  name?: string;
  /** The process id of the tool, or of the `tailscaled` that the driver started for an instance. */
  pid?: number | undefined;
}

/** Opens a public HTTPS URL to a local port. */
export interface TunnelDriver extends Driver {
  /**
   * Opens a tunnel to `http://<tunnel.targetHost>:<port>` and resolves with its public URL. A tool driver
   * resolves only after the URL answers over HTTPS (the readiness check).
   * Rejects with LaunchwrightError: `tunnel.port.invalid`, `tunnel.hostname.unsupported`,
   * `tunnel.binary.missing`, `tunnel.exited`, `tunnel.timeout`, `tunnel.command.failed`,
   * `tunnel.not-ready`, `tunnel.tailscale.socket`, `tunnel.tailscale.down` or `tunnel.tailscale.busy`.
   */
  open(port: number, opts?: TunnelOpenOptions): Promise<Tunnel>;
  /** The tunnels of this driver that are open now. A tool that exits drops its tunnel and resolves its `closed`. */
  status(): Promise<TunnelInfo[]>;
  /** Closes every open tunnel of this driver. */
  closeAll(): Promise<void>;
}
