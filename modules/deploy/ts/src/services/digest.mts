/** True when two image digests name the same image. Null equals only null, undefined only undefined. */
export function sameDigest(digest: string | null | undefined, otherDigest: string | null | undefined): boolean {
  // eslint-disable-next-line no-restricted-syntax -- an image digest is a public content address, not a secret
  return digest === otherDigest;
}
