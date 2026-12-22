// The async options of a searchable list: one read at a time, first a search and then its next pages.

/** Reads the first page of the options that match `query`. A newer query aborts `signal`. */
export type OptionSearch<O> = (query: string, signal: AbortSignal) => Promise<readonly O[]>;

/**
 * The end of the list shows. The caller adds the next page to `options`, or gives a promise: the
 * list shows its loading row until it settles, and adds the options it resolves to. An answer with
 * no options means that there is no more. `count` is the number of the options in the list.
 */
export type OptionPage<O> = (query: string, count: number, signal: AbortSignal) => void | Promise<readonly O[] | void>;

export interface OptionSourceProps<O> {
  search?: OptionSearch<O> | undefined;
  onEndReached?: OptionPage<O> | undefined;
}

export interface OptionSourceState<O> {
  /** The answer of the last search and its pages. Null: the list shows `options`. */
  found: readonly O[] | null;
  searching: boolean;
  /** The next page loads. */
  more: boolean;
  /** The last read failed. The next query reads again. */
  failed: boolean;
}

/** The pause after the last letter before a search starts, in ms. */
export const SEARCH_PAUSE_MS = 200;

export class OptionSource<O> {
  private reading: AbortController | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The query and the count of the last page request, so one end asks once. */
  private asked = '';

  constructor(
    private readonly props: () => OptionSourceProps<O>,
    private readonly write: (patch: Partial<OptionSourceState<O>>) => void,
  ) {}

  /** Reads the options of `query` after `pauseMs`. Without `search` it drops the loaded pages. */
  ask(query: string, pauseMs = 0): void {
    this.stop();
    const { search } = this.props();
    if (search === undefined) {
      this.write({ found: null, more: false, failed: false });
      return;
    }
    this.write({ searching: true, more: false, failed: false });
    const own = this.begin();
    this.timer = setTimeout(() => this.follow(search(query, own.signal), own, (found) => ({ found, searching: false })), pauseMs);
  }

  /** Asks for the page after `shown`. The same end asks once. */
  next(query: string, shown: readonly O[]): void {
    const { onEndReached } = this.props();
    const question = `${shown.length}:${query}`;
    if (onEndReached === undefined || question === this.asked) return;
    this.asked = question;
    const own = this.begin();
    const answer = onEndReached(query, shown.length, own.signal);
    if (answer === undefined) return;
    this.write({ more: true, failed: false });
    this.follow(answer, own, (page) => (page === undefined || page.length === 0 ? { more: false } : { more: false, found: [...shown, ...page] }));
  }

  /** Aborts the read that runs. */
  stop(): void {
    clearTimeout(this.timer);
    this.reading?.abort();
    this.reading = undefined;
    this.asked = '';
  }

  private begin(): AbortController {
    this.reading?.abort();
    this.reading = new AbortController();
    return this.reading;
  }

  private follow<A>(answer: Promise<A>, own: AbortController, done: (answer: A) => Partial<OptionSourceState<O>>): void {
    answer.then(
      (value) => {
        if (!own.signal.aborted) this.write(done(value));
      },
      (error: unknown) => {
        if (own.signal.aborted) return;
        this.asked = '';
        this.write({ searching: false, more: false, failed: true });
        console.error('ui: the options of a searchable select did not load', error);
      },
    );
  }
}
