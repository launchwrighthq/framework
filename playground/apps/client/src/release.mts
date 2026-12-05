// The release watch of the auth calls of the web client. The generated client
// entry mounts the new-version notice with its own watch of the page payload; this watch reads
// `x-lw-release` of each auth answer.
import { createReleaseWatch, type FetchFn } from '@launchwrighthq/client';

export const releaseWatch = createReleaseWatch();

/** `fetch` that reports the release header of each answer to the watch. */
export const watchedFetch: FetchFn = async (url, init) => {
  const res = await fetch(url, init);
  releaseWatch.observeResponse(res);
  return res;
};
