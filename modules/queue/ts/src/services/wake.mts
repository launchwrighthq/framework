// The wake message of the drivers that send one through a broker.

/** A wake message as a worker reads it. A producer of an older release writes no `kind`. */
export interface WakeMessage {
  id: string;
  generation: number;
  kind?: string;
}

/** The wake message in parsed JSON, or undefined for another shape. */
export function wakeMessage(data: unknown): WakeMessage | undefined {
  const { id, generation, kind } = (data ?? {}) as { id?: unknown; generation?: unknown; kind?: unknown };
  if (typeof id !== 'string' || typeof generation !== 'number' || !Number.isInteger(generation)) return undefined;
  return typeof kind === 'string' ? { id, generation, kind } : { id, generation };
}

/**
 * The wakes of other kinds that one wait sent back to their lanes. A lane can hold many of them, so
 * the wait reads on without a sleep until one comes around again. Then it saw them all, and it sleeps.
 */
export class SentWakes {
  private readonly keys = new Set<string>();

  /** True when `wake` came around. A new round then starts at it. */
  cameAround(wake: WakeMessage): boolean {
    const key = `${wake.id}.${wake.generation}`;
    const again = this.keys.has(key);
    if (again) this.keys.clear();
    this.keys.add(key);
    return again;
  }
}
