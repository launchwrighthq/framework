// The client store of A/B tests. It imports no Node module and no kernel code.

/** The answer of `GET /v1/abtests/launch`. */
export interface LaunchAnswer {
  groups: Record<string, string>;
  proofs: Record<string, string>;
}

/** The body of `POST /v1/abtests/events`, without `surface`: the store adds it. */
export type AbtestEventBody =
  | { kind: 'exposed'; exposureId: string; test: string; group: string; proof?: string; subjectRef?: string }
  | { kind: 'action'; exposureId: string; test: string; action: string };

export interface AbtestsClientOptions {
  /** Posts one event, for example `api.post('/v1/abtests/events', body)` with `keepalive`. */
  post: (body: AbtestEventBody & { surface: string }) => Promise<unknown>;
  /** The surface of this client, one of `abtests.surfaces` of the server. */
  surface: string;
  /** The first group (the control) of each test. A test the launch leaves out shows it. */
  controls: Record<string, string>;
  /** Where the paint store lives. Default `localStorage` when the page has it. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** Default `lw.abtests.groups`. */
  storageKey?: string;
  /** Default `crypto.randomUUID`. */
  uuid?: () => string;
  /** Loads the launch answer, for example `api.get('/v1/abtests/launch')`. `refresh` needs it. */
  load?: () => Promise<LaunchAnswer>;
  /**
   * Gets a failed post, or a failed `load` with `body` null. Default: `console.warn` with the event
   * kind and test. A post and a load never reject into the app.
   */
  onError?: (error: unknown, body: AbtestEventBody | null) => void;
}

export interface AbtestsClient {
  /** Takes a launch answer and keeps its resolved groups for the next page load. */
  setLaunch(answer: LaunchAnswer): void;
  /**
   * Drops the launch answer, whose proofs sign the old subject, and loads it again with `load`.
   * Call it at sign-in, sign-out and an account switch. Exposures wait for the new answer. Only
   * the answer of the latest call counts.
   */
  refresh(): Promise<void>;
  /** Forgets the paint store, at sign-out: the next person of this browser may be in another group. */
  forget(): void;
  /** The group of `test`: the held group, else the launch group, else the control. Not for paint before a launch. */
  group(test: string): string;
  /** The group to paint: the held or launch group, else the remembered one, else null. Never exposed. */
  shown(test: string): string | null;
  proof(test: string): string | undefined;
  /**
   * Posts one exposure and gives its id. The exposure carries the group and proof of the launch
   * answer: before the launch it waits for `setLaunch`. `hold` keeps the group until `release`.
   */
  expose(test: string, opts?: { subjectRef?: string; hold?: boolean }): string;
  /** Ends the hold of `exposureId`, unless a later exposure holds the test. */
  release(test: string, exposureId: string): void;
  /** Posts one action under the latest exposure of `test`, after that exposure's post settled. Without an exposure it posts nothing. */
  act(test: string, action: string): void;
  /** Calls `fn` on each change of a group. Gives the function that stops it. */
  subscribe(fn: () => void): () => void;
  /** A number that changes with each change, for `useSyncExternalStore`. */
  version(): number;
}

function pageStorage(): AbtestsClientOptions['storage'] {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch (error) {
    if (error instanceof DOMException) return null;
    throw error;
  }
}

/** The client store of one page. */
export function createAbtests(opts: AbtestsClientOptions): AbtestsClient {
  const storage = opts.storage === undefined ? pageStorage() : opts.storage;
  const key = opts.storageKey ?? 'lw.abtests.groups';
  const uuid = opts.uuid ?? (() => crypto.randomUUID());
  const onError =
    opts.onError ??
    ((error: unknown, body: AbtestEventBody | null) => console.warn(body === null ? 'abtests: the launch answer did not load' : `abtests: the ${body.kind} post of ${body.test} failed`, error));
  let loads = 0;
  const listeners = new Set<() => void>();
  const latest = new Map<string, { id: string; posted: Promise<void> }>();
  // A held group is null while its exposure waits for the launch answer.
  const held = new Map<string, { exposureId: string; group: string | null }>();
  const waiting: Array<{ exposureId: string; test: string; subjectRef: string | undefined; settle: (posted: Promise<void>) => void }> = [];
  let launch: LaunchAnswer | null = null;
  let version = 0;

  const read = (): Record<string, string> => {
    let raw: string | null = null;
    try {
      raw = storage?.getItem(key) ?? null;
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
    }
    if (raw === null) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) return {};
      return Object.fromEntries(Object.entries(parsed).filter(([t, g]) => typeof g === 'string' && Object.hasOwn(opts.controls, t))) as Record<string, string>;
    } catch (error) {
      // A half-written value means "this browser does not know": paint nothing rather than guess.
      if (error instanceof SyntaxError) return {};
      throw error;
    }
  };
  let remembered = read();

  const write = (value: Record<string, string> | null): void => {
    try {
      if (value === null) storage?.removeItem(key);
      else storage?.setItem(key, JSON.stringify(value));
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
    }
  };
  const changed = (): void => {
    version++;
    for (const fn of [...listeners]) fn();
  };
  const send = (body: AbtestEventBody): Promise<void> =>
    opts.post({ ...body, surface: opts.surface }).then(
      () => undefined,
      (error: unknown) => onError(error, body),
    );

  const post = (exposureId: string, test: string, subjectRef: string | undefined): Promise<void> => {
    const group = client.group(test);
    const proof = client.proof(test);
    const entry = held.get(test);
    if (entry?.exposureId === exposureId) entry.group = group;
    return send({ kind: 'exposed', exposureId, test, group, ...(proof === undefined ? {} : { proof }), ...(subjectRef === undefined ? {} : { subjectRef }) });
  };

  const client: AbtestsClient = {
    setLaunch(answer) {
      launch = answer;
      // Resolved: a test the launch leaves out is off, so the reader saw its control.
      remembered = Object.fromEntries(Object.entries(opts.controls).map(([t, control]) => [t, answer.groups[t] ?? control]));
      write(remembered);
      for (const w of waiting.splice(0)) w.settle(post(w.exposureId, w.test, w.subjectRef));
      changed();
    },
    refresh() {
      const load = opts.load;
      if (load === undefined) throw new Error('abtests: refresh needs the load option of createAbtests');
      const mine = ++loads;
      launch = null;
      changed();
      return load().then(
        (answer) => {
          if (mine === loads) client.setLaunch(answer);
        },
        (error: unknown) => onError(error, null),
      );
    },
    forget() {
      remembered = {};
      write(null);
      changed();
    },
    group: (test) => held.get(test)?.group ?? launch?.groups[test] ?? opts.controls[test] ?? '',
    shown: (test) => held.get(test)?.group ?? (launch === null ? (remembered[test] ?? null) : (launch.groups[test] ?? opts.controls[test] ?? null)),
    proof: (test) => launch?.proofs[test],
    expose(test, o = {}) {
      const exposureId = uuid();
      if (o.hold === true) held.set(test, { exposureId, group: null });
      // The server refuses a group without its proof, so before the launch the exposure waits.
      const posted =
        launch === null
          ? new Promise<void>((resolve) => waiting.push({ exposureId, test, subjectRef: o.subjectRef, settle: resolve }))
          : post(exposureId, test, o.subjectRef);
      latest.set(test, { id: exposureId, posted });
      if (o.hold === true) changed();
      return exposureId;
    },
    release(test, exposureId) {
      if (held.get(test)?.exposureId !== exposureId) return;
      held.delete(test);
      changed();
    },
    act(test, action) {
      const exposure = latest.get(test);
      if (exposure === undefined) return;
      void exposure.posted.then(() => send({ kind: 'action', exposureId: exposure.id, test, action }));
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    version: () => version,
  };
  return client;
}
