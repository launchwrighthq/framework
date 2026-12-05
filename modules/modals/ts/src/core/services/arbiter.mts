// The modal arbiter: one slot for the modals that the reader did not ask for. At a
// quiet moment it raises the ready candidate with the highest rank, or nothing. It keeps no loser:
// the next moment asks every candidate again, so a modal about a past moment never opens late.
//
// One arbiter serves one page load. Its count of raises is per page load; the cooldown stamp of the
// last close lives in storage, so a reload keeps it.
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { openOverlayCount, subscribeOverlays } from '@launchwrighthq/ui';
import { fetchRecorder, type ModalRecorder } from './recorder.mts';
import type { ModalEventRequest, ModalOutcome, ModalShowFacts, ModalSurface } from './wire.mts';

/** When the arbiter asks its candidates. The core fires `arrival`; a product names more moments. */
export type ModalMoment = 'arrival' | (string & {});

/** A modal that the reader did not ask for. It never opens itself: the arbiter calls `raise`. */
export interface ModalCandidate {
  id: string;
  /** Higher wins. Take it from the table of `defineModalRanks`. */
  rank: number;
  moments: readonly ModalMoment[];
  /**
   * Skips the budget checks (fewer than `perDocument` raises, the cooldown) and never counts in
   * them. A function is read per moment; its answer at the raise holds for the close of that raise.
   */
  exempt?: boolean | (() => boolean);
  /** May rise by `requestInstant`, with no moment, exempt from the budget. */
  instant?: boolean;
  /** A route change never closes it, and no ask replaces it. Only its own `release` frees the slot. */
  blocking?: boolean;
  /** May rise over exactly one open overlay while this gives true: the dialog its moment happens in. */
  overHost?: () => boolean;
  /** False: the arbiter records no show of this candidate. Default true. */
  record?: boolean;
  /** Synchronous and cheap: a cap, the route, the session. */
  eligible: (path: string) => boolean;
  /** A read or a decode. False, a rejection or the deadline passes to the next candidate. `asked` is true for an instant ask. */
  prepare?: (asked: boolean) => Promise<boolean>;
  /** Draws the modal. Its close must call `release(id, outcome)`. */
  raise: () => void;
  /** Closes the modal without the reader: a route change took its screen, or an ask took the slot. */
  dismiss: () => void;
  /** The facts of the show just raised, read right after `raise`. */
  track?: () => ModalShowFacts;
  /** What a test that can fall back really drew, read at the release. */
  face?: () => string | undefined;
}

/** A synchronous key and value store. The default is `localStorage`, with a memory copy when it refuses. */
export interface SlotStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/** The open overlays. The default is the overlay stack of `ui`: `openOverlayCount` and `subscribeOverlays`. */
export interface OverlayReader {
  count(): number;
  /** Calls `listener` after each open and close. Gives the unsubscribe call. */
  subscribe(listener: () => void): () => void;
}

/** Where a failure happened. It never stops a modal. */
export interface ArbiterFailure {
  step: 'prepare' | 'record';
  modal: string;
}

export interface ArbiterConfig {
  /** How long a path must stay before it counts as an arrival. Default 1500 ms. */
  settleMs?: number;
  /** How long an arrival waits for `whenReady`. Default 10,000 ms. */
  readyCapMs?: number;
  /** The time that all prepares of one moment share. Default 3000 ms. */
  prepareDeadlineMs?: number;
  /** The time of the prepare of one instant ask. Default 10,000 ms. */
  instantPrepareMs?: number;
  /** The quiet time after the close of a modal that is not exempt. Default 10 minutes. */
  cooldownMs?: number;
  /** The raises per page load, exempt ones not counted. Default 2. */
  perDocument?: number;
  /** The storage key of the last close. Default `lw.modals.lastClosedAt`. */
  storageKey?: string;
  storage?: SlotStorage;
  overlays?: OverlayReader;
  /** Resolves when the screen is ready, for example after its first data. Default: at once. */
  whenReady?: () => Promise<void>;
  /** False keeps a candidate out of a moment on this path, for example a checkout route. Default: always true. */
  mayOpenOn?: (candidate: ModalCandidate, path: string) => boolean;
  /** The surface of the records. Default `web`. */
  surface?: () => ModalSurface;
  /** Takes the `shown` and `closed` events. Default `fetchRecorder()`; null records nothing. */
  recorder?: ModalRecorder | null;
  /** A client pixel: `modal.shown` and `modal.closed` with the modal, the variant and the outcome. */
  track?: (name: 'modal.shown' | 'modal.closed', props: Record<string, string>) => void;
  /** Sees a failed prepare or record. Default: one `console.warn` line with the step and the modal id. */
  onError?: (err: unknown, where: ArbiterFailure) => void;
  /** Makes the id of a show. Default `crypto.randomUUID()`. */
  newShowId?: () => string;
  clock?: Clock;
}

/** The options of `configure`: the solicited work that keeps the slot quiet. */
export interface SlotSources {
  /** A true entry keeps every moment and every non-blocking ask waiting, for example a sheet the reader opened by a tap. */
  busy: ReadonlyArray<() => boolean>;
  /** A true entry keeps every ask waiting, a blocking one too, for example a payment in flight. */
  holds?: ReadonlyArray<() => boolean>;
}

export interface Arbiter {
  /** A candidate offers its modal. The returned call withdraws it. A second candidate of one id replaces the first. */
  register(candidate: ModalCandidate): () => void;
  /** Each shell calls it once. */
  configure(sources: SlotSources): void;
  /**
   * Each shell calls it on every change of the bare path. It drops a moment that still prepares,
   * closes the holder as `left` unless it is blocking, and fires `arrival` after `settleMs` once
   * the screen is ready.
   */
  arriveAt(path: string): void;
  /** A candidate's facts changed after the arrival of its screen: arrive there again. Nothing while the slot is held. */
  arriveAgain(): void;
  /** Raises the best eligible and prepared candidate of `moment`, or nothing. Gives the id it raised. */
  fireMoment(moment: ModalMoment, path: string): Promise<string | null>;
  /**
   * An instant candidate asks for the slot now. It takes an empty slot or an ordinary holder, and
   * waits under a blocking holder or a holder raised by an ask of higher or equal rank. An ask for
   * an id not registered yet waits for its registration. A `quiet` ask never replaces a holder and
   * waits for no open overlay.
   */
  requestInstant(id: string, opts?: { quiet?: boolean }): void;
  /** Withdraws a waiting ask. A raised holder leaves only by its own `release`. */
  cancelInstant(id: string): void;
  /** The shells call it when the busy list and the holds turn empty: a held ask rises now. */
  resumeAsks(): void;
  /** The holder closed. A close that is not exempt starts the cooldown. */
  release(id: string, outcome?: ModalOutcome, extra?: { face?: string }): void;
  /** The id of the holder, or null. */
  holder(): string | null;
  /** Calls `listener` with the holder after each change. Gives the unsubscribe call. */
  subscribe(listener: (holder: string | null) => void): () => void;
  /** Forgets the page load and the cooldown stamp: a test reset. */
  reset(): void;
}

/** The default numbers of the gate. */
export const ARBITER_DEFAULTS = {
  settleMs: 1500,
  readyCapMs: 10_000,
  prepareDeadlineMs: 3000,
  instantPrepareMs: 10_000,
  cooldownMs: 10 * 60 * 1000,
  perDocument: 2,
  storageKey: 'lw.modals.lastClosedAt',
} as const;

function isAbort(err: unknown): boolean {
  return (err as { name?: unknown } | null)?.name === 'AbortError';
}

/** `localStorage` when the page has one and it takes writes, else a memory map. */
export function browserStorage(): SlotStorage {
  const memory = new Map<string, string>();
  const local = (): Storage | undefined => {
    try {
      return typeof localStorage === 'undefined' ? undefined : localStorage;
    } catch (err) {
      // A sandboxed frame throws SecurityError on access: the memory map serves.
      if (err instanceof DOMException) return undefined;
      throw err;
    }
  };
  const attempt = <T,>(fn: (s: Storage) => T, fallback: () => T): T => {
    const s = local();
    if (s === undefined) return fallback();
    try {
      return fn(s);
    } catch (err) {
      // A full or refused storage (QuotaExceededError, SecurityError): the memory map serves.
      if (err instanceof DOMException) return fallback();
      throw err;
    }
  };
  return {
    get: (key) => attempt((s) => s.getItem(key), () => memory.get(key) ?? null),
    set: (key, value) => {
      memory.set(key, value);
      attempt(
        (s) => s.setItem(key, value),
        () => undefined,
      );
    },
    remove: (key) => {
      memory.delete(key);
      attempt(
        (s) => s.removeItem(key),
        () => undefined,
      );
    },
  };
}

const uiOverlays: OverlayReader = { count: openOverlayCount, subscribe: subscribeOverlays };

function warn(err: unknown, where: ArbiterFailure): void {
  console.warn(`modals: the ${where.step} of modal "${where.modal}" failed`, err);
}

function newUuid(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID === undefined) throw new LaunchwrightError('modals.show-id', 'This page has no crypto.randomUUID. Pass newShowId to createArbiter.');
  return c.randomUUID();
}

function positive(name: string, value: number): number {
  if (!Number.isFinite(value) || value < 0) throw new LaunchwrightError('modals.config', `Arbiter option ${name} must be a number of 0 or more.`, { context: { name } });
  return value;
}

/** The resolved options of one arbiter. */
interface ArbiterSettings {
  settleMs: number;
  readyCapMs: number;
  prepareDeadlineMs: number;
  instantPrepareMs: number;
  cooldownMs: number;
  perDocument: number;
  storageKey: string;
  storage: SlotStorage;
  overlays: OverlayReader;
  clock: Clock;
  recorder: ModalRecorder | null;
  onError: (err: unknown, where: ArbiterFailure) => void;
  newShowId: () => string;
  surface: () => ModalSurface;
  mayOpenOn: (candidate: ModalCandidate, path: string) => boolean;
  /** The config as given: `whenReady` and `track` are read from it at each call. */
  config: ArbiterConfig;
}

function arbiterSettings(config: ArbiterConfig): ArbiterSettings {
  return {
    settleMs: positive('settleMs', config.settleMs ?? ARBITER_DEFAULTS.settleMs),
    readyCapMs: positive('readyCapMs', config.readyCapMs ?? ARBITER_DEFAULTS.readyCapMs),
    prepareDeadlineMs: positive('prepareDeadlineMs', config.prepareDeadlineMs ?? ARBITER_DEFAULTS.prepareDeadlineMs),
    instantPrepareMs: positive('instantPrepareMs', config.instantPrepareMs ?? ARBITER_DEFAULTS.instantPrepareMs),
    cooldownMs: positive('cooldownMs', config.cooldownMs ?? ARBITER_DEFAULTS.cooldownMs),
    perDocument: positive('perDocument', config.perDocument ?? ARBITER_DEFAULTS.perDocument),
    storageKey: config.storageKey ?? ARBITER_DEFAULTS.storageKey,
    storage: config.storage ?? browserStorage(),
    overlays: config.overlays ?? uiOverlays,
    clock: config.clock ?? systemClock,
    recorder: config.recorder === undefined ? fetchRecorder() : config.recorder,
    onError: config.onError ?? warn,
    newShowId: config.newShowId ?? newUuid,
    surface: config.surface ?? ((): ModalSurface => 'web'),
    mayOpenOn: config.mayOpenOn ?? (() => true),
    config,
  };
}

/** The state of the slot of one page load. */
interface SlotState {
  holderId: string | null;
  listeners: Set<(holder: string | null) => void>;
  candidates: Map<string, ModalCandidate>;
  busy: ReadonlyArray<() => boolean>;
  holds: ReadonlyArray<() => boolean>;
  raised: number;
  /** This page load's own stamp, which holds when the storage refuses the write. */
  lastClosedAt: number | null;
  /** Moves on every route change, so a moment that still prepares knows its screen is gone. */
  epoch: number;
  preparing: boolean;
  arrival: AbortController | undefined;
  /** The screen whose arrival fired, until the next route change. A late candidate joins it. */
  settledPath: string | null;
  /** Whether the close of the holder skips the cooldown, fixed at the raise. */
  holderExempt: boolean;
  /** Set while the arbiter dismisses the holder: `left` for a route change, `replaced` for an ask. */
  forced: ModalOutcome | null;
  /** The waiting instant asks by id. The value marks a quiet ask. */
  pending: Map<string, boolean>;
  /** Asks whose prepare said yes, so a wait under a higher ask never prepares twice. */
  prepared: Set<string>;
  /** Whether the holder rose by an ask. */
  holderAsked: boolean;
  /** The ask whose prepare runs or whose raise takes the slot: one at a time. */
  serving: { id: string } | null;
  /** The show of the holder: its close names it. */
  show: { id: string; modal: string; surface: ModalSurface; variant?: string } | null;
  clearWait: (() => void) | null;
  clearAsk: (() => void) | null;
}

function emptySlot(): SlotState {
  return {
    holderId: null,
    listeners: new Set(),
    candidates: new Map(),
    busy: [],
    holds: [],
    raised: 0,
    lastClosedAt: null,
    epoch: 0,
    preparing: false,
    arrival: undefined,
    settledPath: null,
    holderExempt: false,
    forced: null,
    pending: new Map(),
    prepared: new Set(),
    holderAsked: false,
    serving: null,
    show: null,
    clearWait: null,
    clearAsk: null,
  };
}

/** The gate checks and the timed prepare of a candidate. */
function slotGate(s: ArbiterSettings, st: SlotState) {
  const isHeld = (): boolean => st.holds.some((holding) => holding());
  const isBusy = (): boolean => st.busy.some((b) => b());
  const overlaysAllow = (c: ModalCandidate): boolean => s.overlays.count() === 0 || (s.overlays.count() === 1 && c.overHost?.() === true);
  const isExempt = (c: ModalCandidate): boolean => (typeof c.exempt === 'function' ? c.exempt() : c.exempt === true);
  /** The later of the stored stamp and this page load's own. */
  const closedAt = (): number | null => Math.max(Number(s.storage.get(s.storageKey)) || 0, st.lastClosedAt ?? 0) || null;
  return {
    isHeld,
    isBusy,
    overlaysAllow,
    isExempt,
    setHolder(id: string | null): void {
      st.holderId = id;
      for (const listener of [...st.listeners]) listener(id);
    },
    /** Calls `fn` once when the last open overlay closes. Gives the unsubscribe call. */
    onOverlaysClear: (fn: () => void): (() => void) =>
      s.overlays.subscribe(() => {
        if (s.overlays.count() === 0) fn();
      }),
    /** Gate checks 1 to 3: the slot is empty, no ask waits, no overlay is open, nothing is busy or held. */
    isQuiet: (c: ModalCandidate): boolean => st.holderId === null && st.pending.size === 0 && overlaysAllow(c) && !isHeld() && !isBusy(),
    /** Gate checks 4 and 5, which an exempt candidate skips. */
    isWithinBudget(c: ModalCandidate, now: number): boolean {
      if (isExempt(c)) return true;
      if (st.raised >= s.perDocument) return false;
      const closed = closedAt();
      return closed === null || now - closed >= s.cooldownMs;
    },
    /** The answer of `prepare` within `ms`. A rejection or the deadline is a no. */
    async isPrepared(c: ModalCandidate, ms: number, asked: boolean): Promise<boolean> {
      if (c.prepare === undefined) return true;
      const timer = new AbortController();
      const deadline = s.clock.sleep(ms, timer.signal).then(
        () => false,
        (err: unknown) => {
          if (isAbort(err)) return false;
          throw err;
        },
      );
      const answer = c.prepare(asked).then(
        (ready) => ready === true,
        (err: unknown) => {
          s.onError(err, { step: 'prepare', modal: c.id });
          return false;
        },
      );
      try {
        return await Promise.race([answer, deadline]);
      } finally {
        timer.abort();
      }
    },
  };
}
type SlotGate = ReturnType<typeof slotGate>;

/** The `shown` and `closed` records of the holder's show. */
function showRecords(s: ArbiterSettings, st: SlotState) {
  const send = (event: ModalEventRequest, keepalive: boolean): void => {
    if (s.recorder === null) return;
    s.recorder(event, { keepalive }).catch((err: unknown) => s.onError(err, { step: 'record', modal: event.modal }));
  };
  return {
    /** Opens the record of the show. A throw from `track` or the show id costs the record, never the modal. */
    recordShown(c: ModalCandidate): void {
      st.show = null;
      if (c.record === false) return;
      try {
        const raw = c.track?.() ?? {};
        const facts: ModalShowFacts = {};
        for (const key of ['abtest', 'variant', 'proof', 'subjectRef'] as const) if (typeof raw[key] === 'string') facts[key] = raw[key];
        const show = { id: s.newShowId(), modal: c.id, surface: s.surface(), ...(facts.variant !== undefined ? { variant: facts.variant } : {}) };
        st.show = show;
        send({ event: 'shown', showId: show.id, modal: c.id, surface: show.surface, ...facts }, false);
        s.config.track?.('modal.shown', { modal: c.id, surface: show.surface, ...(facts.variant !== undefined ? { variant: facts.variant } : {}) });
      } catch (err) {
        st.show = null;
        s.onError(err, { step: 'record', modal: c.id });
      }
    },
    /** Fills the record of the show with its close. */
    recordClosed(outcome: ModalOutcome | undefined, face: string | undefined): void {
      if (st.show === null) return;
      const { id, modal, variant } = st.show;
      const where = st.show.surface;
      st.show = null;
      send({ event: 'closed', showId: id, modal, surface: where, ...(outcome !== undefined ? { outcome } : {}), ...(face !== undefined ? { face } : {}) }, true);
      s.config.track?.('modal.closed', { modal, surface: where, outcome: outcome ?? 'none', ...(variant !== undefined ? { variant } : {}) });
    },
  };
}

/** The raise and release of the holder, and the instant asks that take the slot. */
function slotHolder(s: ArbiterSettings, st: SlotState, gate: SlotGate) {
  const records = showRecords(s, st);

  /** Gives the slot to `c` and draws it. An exempt raise spends no budget. A quiet ask's close still starts the cooldown. */
  const hold = (c: ModalCandidate, exempt: boolean, asked = false, quiet = false): void => {
    gate.setHolder(c.id);
    st.holderExempt = exempt && !quiet;
    st.holderAsked = asked;
    if (!exempt) st.raised += 1;
    c.raise();
    // A raise that found nothing to say released at once and showed nothing.
    if (st.holderId === c.id) records.recordShown(c);
  };

  /** The arbiter takes the holder away: its `dismiss`, then the release with `outcome`. */
  const takeDown = (id: string, outcome: ModalOutcome): void => {
    const face = st.candidates.get(id)?.face?.();
    st.forced = outcome;
    try {
      st.candidates.get(id)?.dismiss();
    } finally {
      st.forced = null;
    }
    release(id, outcome, face === undefined ? {} : { face });
  };

  /** The registered ask of the highest rank. */
  const bestAsk = (): ModalCandidate | undefined => {
    let best: ModalCandidate | undefined;
    for (const id of st.pending.keys()) {
      const asking = st.candidates.get(id);
      if (asking !== undefined && (best === undefined || asking.rank > best.rank)) best = asking;
    }
    return best;
  };

  /**
   * An ask takes an empty slot or an ordinary holder. It waits under a blocking holder and under a
   * holder raised by an ask of higher or equal rank. A quiet ask takes only an empty slot with no
   * open overlay but its host.
   */
  const mayTake = (asking: ModalCandidate): boolean => {
    if (gate.isHeld() || (asking.blocking !== true && gate.isBusy())) return false;
    if (st.pending.get(asking.id) === true) return st.holderId === null && gate.overlaysAllow(asking);
    if (st.holderId === null) return true;
    const held = st.candidates.get(st.holderId);
    if (held?.blocking === true) return false;
    return !st.holderAsked || (held?.rank ?? 0) < asking.rank;
  };

  /** Closes the holder as `replaced`, then raises the ask, exempt from the budget. */
  const raiseAsk = (asking: ModalCandidate): void => {
    const quiet = st.pending.get(asking.id) === true;
    st.pending.delete(asking.id);
    st.prepared.delete(asking.id);
    // The release of the old holder must not serve another ask into the slot this one takes.
    st.serving = { id: asking.id };
    try {
      if (st.holderId !== null) takeDown(st.holderId, 'replaced');
    } finally {
      st.serving = null;
    }
    hold(asking, true, true, quiet);
  };

  const serveWhenClear = (): void => {
    st.clearAsk?.();
    st.clearAsk = null;
    serveInstant();
  };

  /** Serves the best waiting ask: its prepare first, then the raise when the take rules still allow. */
  const serveInstant = (): void => {
    if (st.serving !== null) return;
    const best = bestAsk();
    if (best === undefined) return;
    if (!mayTake(best)) {
      if (st.pending.get(best.id) === true && s.overlays.count() > 0) st.clearAsk ??= gate.onOverlaysClear(serveWhenClear);
      return;
    }
    if (best.prepare === undefined || st.prepared.has(best.id)) {
      raiseAsk(best);
      return;
    }
    void prepareAsk(best);
  };

  /** The prepare of an ask. A reset or another serve while it ran makes its answer stale. */
  const prepareAsk = async (asking: ModalCandidate): Promise<void> => {
    const run = { id: asking.id };
    st.serving = run;
    const ready = await gate.isPrepared(asking, s.instantPrepareMs, true);
    if (st.serving !== run) return;
    st.serving = null;
    const asked = st.pending.has(asking.id) && st.candidates.get(asking.id) === asking;
    if (asked && !ready) st.pending.delete(asking.id);
    if (asked && ready) st.prepared.add(asking.id);
    if (asked && ready && bestAsk() === asking && mayTake(asking)) raiseAsk(asking);
    serveInstant();
  };

  function release(id: string, outcome?: ModalOutcome, extra: { face?: string } = {}): void {
    if (st.holderId !== id) return;
    gate.setHolder(null);
    records.recordClosed(st.forced ?? outcome, extra.face ?? st.candidates.get(id)?.face?.());
    if (!st.holderExempt) {
      st.lastClosedAt = s.clock.now();
      s.storage.set(s.storageKey, String(st.lastClosedAt));
    }
    serveInstant();
  }

  return { hold, takeDown, release, serveInstant };
}
type SlotHolder = ReturnType<typeof slotHolder>;

/** The moments: a fired moment raises its best candidate, and a settled path fires `arrival`. */
function slotMoments(s: ArbiterSettings, st: SlotState, gate: SlotGate, holder: SlotHolder) {
  async function fireMoment(moment: ModalMoment, path: string): Promise<string | null> {
    if (st.preparing) return null;
    const start = s.clock.now();
    const ranked = [...st.candidates.values()]
      .filter((c) => c.moments.includes(moment) && gate.isQuiet(c) && gate.isWithinBudget(c, start) && s.mayOpenOn(c, path) && c.eligible(path))
      .sort((a, b) => b.rank - a.rank);
    if (ranked.length === 0) return null;
    const mine = st.epoch;
    st.preparing = true;
    try {
      for (const c of ranked) {
        const left = start + s.prepareDeadlineMs - s.clock.now();
        if (left <= 0) return null;
        const ready = await gate.isPrepared(c, left, false);
        if (mine !== st.epoch) return null;
        if (!ready) continue;
        if (!gate.isQuiet(c) || !gate.isWithinBudget(c, s.clock.now())) return null;
        holder.hold(c, gate.isExempt(c));
        return c.id;
      }
      return null;
    } finally {
      if (mine === st.epoch) st.preparing = false;
    }
  }

  /** The arrival of the settled path, once the screen is ready and no later path replaced it. */
  const fireArrival = async (path: string, mine: number, signal: AbortSignal): Promise<void> => {
    try {
      await s.clock.sleep(s.settleMs, signal);
      const cap = new AbortController();
      try {
        await Promise.race([s.config.whenReady?.() ?? Promise.resolve(), s.clock.sleep(s.readyCapMs, cap.signal)]);
      } finally {
        cap.abort();
      }
    } catch (err) {
      // A later path aborted the settle: its own arrival runs.
      if (isAbort(err)) return;
      throw err;
    }
    if (mine !== st.epoch) return;
    st.settledPath = path;
    await fireMoment('arrival', path);
  };

  function arriveAt(path: string): void {
    st.epoch += 1;
    st.settledPath = null;
    st.preparing = false;
    st.arrival?.abort();
    if (st.holderId !== null && st.candidates.get(st.holderId)?.blocking !== true) holder.takeDown(st.holderId, 'left');
    const mine = st.epoch;
    st.arrival = new AbortController();
    void fireArrival(path, mine, st.arrival.signal);
  }

  const arriveWhenClear = (): void => {
    st.clearWait?.();
    st.clearWait = null;
    arriveAgain();
  };

  function arriveAgain(): void {
    if (st.settledPath === null || st.holderId !== null) return;
    if (s.overlays.count() > 0) st.clearWait ??= gate.onOverlaysClear(arriveWhenClear);
    arriveAt(st.settledPath);
  }

  return { fireMoment, arriveAt, arriveAgain };
}

/** Forgets the page load: the candidates, the budget, the asks and the open waits. The epoch moves on. */
function resetSlot(s: ArbiterSettings, st: SlotState, gate: SlotGate): void {
  st.arrival?.abort();
  st.candidates.clear();
  st.busy = [];
  st.holds = [];
  st.raised = 0;
  st.lastClosedAt = null;
  s.storage.remove(s.storageKey);
  st.settledPath = null;
  st.epoch += 1;
  st.preparing = false;
  st.holderExempt = false;
  st.forced = null;
  st.pending.clear();
  st.prepared.clear();
  st.holderAsked = false;
  st.serving = null;
  st.show = null;
  st.clearWait?.();
  st.clearWait = null;
  st.clearAsk?.();
  st.clearAsk = null;
  gate.setHolder(null);
}

/** Makes the arbiter of one page load. */
export function createArbiter(config: ArbiterConfig = {}): Arbiter {
  const s = arbiterSettings(config);
  const st = emptySlot();
  const gate = slotGate(s, st);
  const holder = slotHolder(s, st, gate);
  const { fireMoment, arriveAt, arriveAgain } = slotMoments(s, st, gate, holder);
  const { release, serveInstant } = holder;

  return {
    register(candidate) {
      st.candidates.set(candidate.id, candidate);
      if (st.pending.has(candidate.id)) {
        if (candidate.instant === true) serveInstant();
        else st.pending.delete(candidate.id);
      }
      // Its code landed after the screen settled, as a lazy chunk on a slow network does.
      if (st.settledPath !== null) void fireMoment('arrival', st.settledPath);
      return () => {
        if (st.candidates.get(candidate.id) !== candidate) return;
        st.pending.delete(candidate.id);
        st.prepared.delete(candidate.id);
        release(candidate.id);
        st.candidates.delete(candidate.id);
      };
    },
    configure(sources) {
      st.busy = sources.busy;
      st.holds = sources.holds ?? [];
    },
    arriveAt,
    arriveAgain,
    fireMoment,
    requestInstant(id, opts = {}) {
      const asking = st.candidates.get(id);
      if ((asking !== undefined && asking.instant !== true) || st.holderId === id) return;
      st.pending.set(id, (st.pending.get(id) ?? true) && opts.quiet === true);
      serveInstant();
    },
    cancelInstant(id) {
      st.pending.delete(id);
      st.prepared.delete(id);
    },
    resumeAsks: () => serveInstant(),
    release,
    holder: () => st.holderId,
    subscribe(listener) {
      st.listeners.add(listener);
      return () => {
        st.listeners.delete(listener);
      };
    },
    reset: () => resetSlot(s, st, gate),
  };
}
