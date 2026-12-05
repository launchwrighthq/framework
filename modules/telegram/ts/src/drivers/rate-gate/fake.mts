// The test rate gate: the memory gate with each pause recorded.
import { MemoryRateGate } from './memory.mts';

export class FakeRateGate extends MemoryRateGate {
  readonly pauses: Array<{ key: string; untilMs: number }> = [];

  constructor(cfg: Record<string, unknown> = {}, deps: { now?: () => number } = {}) {
    super(cfg, deps, 'fake');
  }

  override async pause(key: string, untilMs: number): Promise<void> {
    this.pauses.push({ key, untilMs });
    return super.pause(key, untilMs);
  }
}
