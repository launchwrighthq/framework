import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { runTool, type ToolSpec } from './process.mts';

/** The part of `tailscale status --json` that the drivers read. */
const statusJson = z.looseObject({
  BackendState: z.string(),
  Self: z.looseObject({ DNSName: z.string(), TailscaleIPs: z.array(z.string()).nullish(), Tags: z.array(z.string()).nullish() }),
  CurrentTailnet: z.looseObject({ MagicDNSSuffix: z.string().nullish() }).nullish(),
});

/** A line of `tailscale serve` or `tailscale funnel` when the control server gives no HTTPS certificates. */
const NO_HTTPS = /https feature|501 Not Implemented/i;

/** The hint that a `tunnel.command.failed` error of serve or funnel gets for a `NO_HTTPS` line. */
const NO_HTTPS_HINT =
  'The tailnet control server does not offer HTTPS certificates. Tailscale serve and funnel need them, and a self-hosted control server may not have them. Turn on HTTPS certificates on the tailnet, or use another driver.';

/**
 * Runs `spec` (`tailscale serve` or `tailscale funnel`) and resolves with its stdout. When the output
 * names the HTTPS feature or a 501, the `tunnel.command.failed` error gets `NO_HTTPS_HINT`.
 */
export async function tailscaleServe(spec: ToolSpec): Promise<string> {
  try {
    return await runTool(spec);
  } catch (err) {
    if (!(err instanceof LaunchwrightError) || err.code !== 'tunnel.command.failed') throw err;
    const output = [err.context.stdout, err.context.stderr].flatMap((lines) => (Array.isArray(lines) ? lines.map(String) : []));
    if (!output.some((line) => NO_HTTPS.test(line))) throw err;
    throw new LaunchwrightError(err.code, `${err.message}\n${NO_HTTPS_HINT}`, { cause: err, context: { ...err.context, hint: 'no-https-certificates' } });
  }
}

/** This machine on the tailnet: its DNS name without the trailing dot, and its IPv4 address. */
export interface TailscaleSelf {
  dnsName: string;
  ipv4: string | undefined;
  /** The MagicDNS suffix of the tailnet, such as `example-tailnet.ts.net`. Undefined without a login. */
  suffix: string | undefined;
}

/** The suffix of `CurrentTailnet`, else the part of the DNS name after its first label. */
function suffixOf(current: string | null | undefined, dnsName: string): string | undefined {
  const suffix = (current ?? '').replace(/^\.|\.$/g, '') || dnsName.slice(dnsName.indexOf('.') + 1);
  return suffix === '' || suffix === dnsName ? undefined : suffix.toLowerCase();
}

/** What `tailscale status --json` says about a tailscaled: the backend state, and the node when it has one. */
export interface TailscaleStatus extends TailscaleSelf {
  /** `Running`, `NeedsLogin`, `Stopped`, `Starting`, `NoState` or `NeedsMachineAuth`. */
  state: string;
  tags: string[];
}

/** Reads the output of `tailscale status --json`. Throws `tunnel.tailscale.status` when it is not the expected JSON. */
export function parseStatus(out: string, driver: string): TailscaleStatus {
  let raw: unknown;
  try {
    raw = JSON.parse(out);
  } catch (err) {
    throw new LaunchwrightError('tunnel.tailscale.status', 'tailscale status --json did not print JSON.', {
      cause: err,
      context: { driver },
    });
  }
  const parsed = statusJson.safeParse(raw);
  if (!parsed.success) {
    throw new LaunchwrightError('tunnel.tailscale.status', 'tailscale status --json has no Self.DNSName.', {
      cause: parsed.error,
      context: { driver },
    });
  }
  const { BackendState: state, Self: self } = parsed.data;
  const dnsName = self.DNSName.replace(/\.$/, '');
  return {
    state,
    dnsName,
    suffix: suffixOf(parsed.data.CurrentTailnet?.MagicDNSSuffix, dnsName),
    ipv4: (self.TailscaleIPs ?? []).find((ip) => /^\d+\.\d+\.\d+\.\d+$/.test(ip)),
    tags: self.Tags ?? [],
  };
}

/** True when the backend runs and the node has its tailnet name. */
export function isRunning(status: TailscaleStatus): boolean {
  return status.state === 'Running' && status.dnsName !== '';
}

/** Throws `tunnel.tailscale.down` unless the backend runs. `fix` is the step that the message names. */
export function requireRunning(status: TailscaleStatus, driver: string, fix = 'Run "tailscale up" and join the tailnet.'): TailscaleSelf {
  if (!isRunning(status)) {
    throw new LaunchwrightError('tunnel.tailscale.down', `tailscale is not connected (state ${status.state}). ${fix}`, {
      context: { driver, state: status.state },
    });
  }
  return { dnsName: status.dnsName, ipv4: status.ipv4, suffix: status.suffix };
}

/**
 * Runs `spec` (`tailscale status --json`) and reads this machine's tailnet name and address.
 * Throws `tunnel.tailscale.status` when the output is not the expected JSON, and
 * `tunnel.tailscale.down` when the backend is not running. `fix` is the step that the down message names.
 */
export async function tailscaleSelf(spec: ToolSpec, fix?: string): Promise<TailscaleSelf> {
  return requireRunning(parseStatus(await runTool(spec), spec.driver), spec.driver, fix);
}
