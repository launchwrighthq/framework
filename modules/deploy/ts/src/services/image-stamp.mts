// The release stamp of an image: the build args that change with each commit or release. An image
// that reads one carries the stamp of the commit that built it, so a reused image of an older
// commit reports another release than an image built now. A client bundle compares its stamp with
// the release of the server, so a mix of the two never matches.

/** The build args of the release stamp that the images step passes to each build. */
export const STAMP_ARGS: readonly string[] = ['LW_VERSION', 'LW_RELEASE', 'LW_COMMIT', 'LW_BUILT_AT'];

/** The names that the `ARG` lines of a Dockerfile declare, such as `ARG A B=1`. */
function declaredArgs(dockerfile: string): string[] {
  return [...dockerfile.matchAll(/^[ \t]*ARG[ \t]+([^\r\n]*)$/gim)].flatMap((m) => (m[1] ?? '').trim().split(/\s+/).map((token) => token.split('=')[0] ?? ''));
}

/** The stamp args that a Dockerfile declares. A build arg reaches the build only through an `ARG` line. */
export function stampArgsOf(dockerfile: string): string[] {
  const declared = new Set(declaredArgs(dockerfile));
  return STAMP_ARGS.filter((arg) => declared.has(arg));
}
