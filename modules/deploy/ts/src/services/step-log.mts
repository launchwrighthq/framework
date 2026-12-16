// The stored log of one deploy step: its lines, cut in the middle past 1 MiB.

/** The most bytes that a stored step log keeps. Past it, the first and the last half stay. */
export const STEP_LOG_MAX_BYTES = 1024 * 1024;
const HALF = STEP_LOG_MAX_BYTES / 2;

/** True for a UTF-8 continuation byte: one that never starts a character. */
const continues = (byte: number | undefined): boolean => byte !== undefined && (byte & 0xc0) === 0x80;

/** The lines of one step, one `\n` after each. A cut never splits a UTF-8 character. */
export class StepLogBuffer {
  private readonly head: Buffer[] = [];
  private headBytes = 0;
  private headFull = false;
  private readonly tail: Buffer[] = [];
  private tailBytes = 0;
  private cut = 0;
  private changed = false;

  add(line: string): void {
    let bytes = Buffer.from(`${line}\n`, 'utf8');
    this.changed = true;
    if (!this.headFull) {
      const room = HALF - this.headBytes;
      if (bytes.length <= room) {
        this.head.push(bytes);
        this.headBytes += bytes.length;
        return;
      }
      let end = room;
      while (end > 0 && continues(bytes[end])) end--;
      this.head.push(bytes.subarray(0, end));
      this.headBytes += end;
      this.headFull = true;
      bytes = bytes.subarray(end);
    }
    this.tail.push(bytes);
    this.tailBytes += bytes.length;
    this.dropOldTail();
  }

  /** The text when a line came since the last call, else undefined. */
  takeChanged(): string | undefined {
    if (!this.changed) return undefined;
    this.changed = false;
    return this.text();
  }

  /** The kept lines, with the line `... <n> bytes cut ...` where the middle was dropped. */
  text(): string {
    const head = Buffer.concat(this.head).toString('utf8');
    const tail = Buffer.concat(this.tail).toString('utf8');
    if (this.cut === 0) return head + tail;
    return `${head}${head.endsWith('\n') ? '' : '\n'}... ${this.cut} bytes cut ...\n${tail}`;
  }

  /** Drops the oldest tail bytes past the half, and the rest of a character that the cut starts in. */
  private dropOldTail(): void {
    while (this.tailBytes > HALF) {
      const first = this.tail[0] as Buffer;
      let dropped = Math.min(this.tailBytes - HALF, first.length);
      // Each chunk starts on a character, so only a cut inside the chunk can split one.
      while (dropped < first.length && continues(first[dropped])) dropped++;
      if (dropped === first.length) this.tail.shift();
      else this.tail[0] = first.subarray(dropped);
      this.tailBytes -= dropped;
      this.cut += dropped;
    }
  }
}
