// The one model match of the llm module: the rate lists and the model capability lists use it.

/**
 * The entry of `model`: the entry whose id equals it, else the entry with the longest id that the
 * model id contains, else the entry `*`. Containment keeps a provider prefix and a date suffix
 * matching: `anthropic.claude-opus-5-5` and `claude-opus-5-5-20261103` both find `claude-opus-5-5`.
 */
export function matchModel<T>(entries: readonly T[], model: string, idOf: (entry: T) => string): T | undefined {
  let best: T | undefined;
  let star: T | undefined;
  for (const e of entries) {
    const id = idOf(e);
    if (id === model) return e;
    if (id === '*') star ??= e;
    else if (model.includes(id) && (best === undefined || id.length > idOf(best).length)) best = e;
  }
  return best ?? star;
}

/** True when a list of model ids names `model` (see `matchModel`). */
export const listsModel = (ids: readonly string[], model: string): boolean => matchModel(ids, model, (id) => id) !== undefined;
