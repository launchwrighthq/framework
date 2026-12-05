import type { FetchLike } from '../../src/index.mts';

/** A FetchLike of an endpoint that never answers. A request ends only when its signal aborts. */
export function stalledFetch(): FetchLike & { calls: number } {
  const fn = Object.assign(
    (_url: string, init: { signal?: AbortSignal }): Promise<Response> => {
      fn.calls += 1;
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    },
    { calls: 0 },
  );
  return fn;
}
