// Name rules shared by the resolvers, the tenant service and the domain service.
import { parse } from 'tldts';

/** A tenant slug is one DNS label: it is also a subdomain and a path segment. */
export const TENANT_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Lower case, without a trailing dot and without a port. `[::1]:80` stays an IPv6 literal. */
export function normalizeHost(host: string): string {
  let h = host.trim().toLowerCase();
  if (!h.startsWith('[')) h = h.replace(/:\d*$/, '');
  return h.replace(/\.$/, '');
}

/**
 * True for a DNS name of two or more labels with a top label that is not all digits, at most
 * 253 characters. An IP address or a single label (`localhost`) is not a hostname here.
 */
export function isHostname(host: string): boolean {
  if (host.length > 253) return false;
  const labels = host.split('.');
  if (labels.length < 2) return false;
  if (/^\d+$/.test(labels[labels.length - 1] ?? '')) return false;
  return labels.every((l) => LABEL.test(l));
}

/**
 * True when `host` is a public suffix of the Public Suffix List, private entries included: `co.uk`,
 * `github.io`, `pages.dev`. Many owners share such a name, so no tenant can own it.
 */
export function isPublicSuffix(host: string): boolean {
  return parse(host, { allowPrivateDomains: true }).publicSuffix === host;
}

/** True when `host` is `base` or a subdomain of `base`. */
export function isUnder(host: string, base: string): boolean {
  return host === base || host.endsWith(`.${base}`);
}
