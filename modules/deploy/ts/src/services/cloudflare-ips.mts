// The address ranges of Cloudflare, for a Caddy that answers only Cloudflare (Cloudflare-only
// ingress). `lw deploy cloudflare-ips` writes them to `cloudflare-ips.json` in the folder of the
// targets file from Cloudflare's public list, which needs no token, and `--check` fails when the
// file is stale.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { deployFolder } from './deploy-folder.mts';
import { type FetchLike, readBody, requestJson } from './http.mts';

export const CLOUDFLARE_IPS_URL = 'https://api.cloudflare.com/client/v4/ips';
/** The ranges file of the default targets file, relative to the project root. */
export const CLOUDFLARE_IPS_FILE = 'deploy/cloudflare-ips.json';

/** The ranges file: `cloudflare-ips.json` in the folder of the targets file `file` (`deploy.file`). */
export function cloudflareIpsPath(root: string, file?: string): string {
  return join(deployFolder(root, file), 'cloudflare-ips.json');
}

const V4 = /^(?:\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/;
const V6 = /^[0-9a-f:]+\/\d{1,3}$/i;

/** The ranges of Cloudflare, IPv4 and IPv6. */
export const cloudflareRanges = z.object({
  v4: z.array(z.string().regex(V4)).min(1).max(256),
  v6: z.array(z.string().regex(V6, 'an IPv6 range')).min(1).max(256),
});
export type CloudflareRanges = z.infer<typeof cloudflareRanges>;

const answer = z.object({
  success: z.literal(true),
  result: z.object({ ipv4_cidrs: z.array(z.string()), ipv6_cidrs: z.array(z.string()) }),
});

/** Reads the public list of Cloudflare. A shape that is not the list throws `deploy.target.read`. */
export async function fetchCloudflareRanges(fetchFn: FetchLike): Promise<CloudflareRanges> {
  const res = await requestJson(fetchFn, 'target', 'cloudflare', { url: CLOUDFLARE_IPS_URL }, 'the ranges list');
  const body = readBody(answer, res.body, 'target', 'cloudflare', 'ranges');
  return readBody(cloudflareRanges, { v4: [...body.result.ipv4_cidrs].sort(), v6: [...body.result.ipv6_cidrs].sort() }, 'target', 'cloudflare', 'ranges');
}

/** The text of the ranges file. Sorted, so one list always gives one file. */
export function rangesText(ranges: CloudflareRanges): string {
  return `${JSON.stringify({ source: CLOUDFLARE_IPS_URL, v4: [...ranges.v4].sort(), v6: [...ranges.v6].sort() }, null, 2)}\n`;
}

/** The ranges file of the project, or null when there is none. A broken file throws `deploy.cloudflare.ranges`. */
export async function readCloudflareRanges(root: string, file?: string): Promise<CloudflareRanges | null> {
  const path = cloudflareIpsPath(root, file);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new LaunchwrightError('deploy.cloudflare.ranges', `cannot read ${path}`, { cause });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    throw new LaunchwrightError('deploy.cloudflare.ranges', `${path} is not JSON; run lw deploy cloudflare-ips`, { cause });
  }
  const parsed = cloudflareRanges.safeParse(raw);
  if (!parsed.success) throw new LaunchwrightError('deploy.cloudflare.ranges', `${path} holds no valid ranges; run lw deploy cloudflare-ips`, { cause: parsed.error });
  return parsed.data;
}

export async function writeCloudflareRanges(root: string, ranges: CloudflareRanges, file?: string): Promise<void> {
  const path = cloudflareIpsPath(root, file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, rangesText(ranges));
  await rename(`${path}.tmp`, path);
}
