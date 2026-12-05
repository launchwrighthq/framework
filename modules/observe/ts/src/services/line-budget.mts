// A byte budget for one log line. A forwarder that caps a message (DigitalOcean App Platform cuts
// at 2,048 bytes) breaks the JSON of a longer line, and the widest lines are the error lines. So an
// over-budget line becomes a smaller valid line with `truncated: true` and `origBytes`.

const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');
const jsonBytes = (value: unknown): number => bytes(JSON.stringify(value) ?? '');

/** The keys that name a line. The budget never elides them. */
const KEEP = new Set(['level', 'time', 'msg', 'truncated', 'origBytes']);
/** The keys a cut line keeps beside `msg`. */
const IDENTITY = ['level', 'time', 'pid', 'hostname', 'service'] as const;
/** The fields whose stack the first pass caps. */
const ERROR_FIELDS = ['err', 'error'] as const;

/** Keeps the first line and the first `frames` frames of a stack, and names what it dropped. */
export function capStack(stack: string, frames: number): string {
  const lines = stack.split('\n');
  const head = lines[0] ?? '';
  const rest = lines.slice(1);
  if (rest.length <= frames) return stack;
  const dropped = rest.length - frames;
  return [head, ...rest.slice(0, frames), `    ... ${dropped} more ${dropped === 1 ? 'frame' : 'frames'}`].join('\n');
}

function cutLine(obj: Record<string, unknown>, origBytes: number, maxBytes: number): string | undefined {
  const out: Record<string, unknown> = {};
  for (const k of IDENTITY) if (obj[k] !== undefined) out[k] = obj[k];
  const msg = typeof obj.msg === 'string' ? obj.msg : undefined;
  const marker = (n: number): string => `…[cut ${n}B]`;
  const total = msg === undefined ? 0 : bytes(msg);
  if (msg !== undefined) out.msg = marker(total);
  out.truncated = true;
  out.origBytes = origBytes;
  let room = maxBytes - jsonBytes(out);
  if (room < 0) return undefined;
  if (msg === undefined) return JSON.stringify(out);
  let kept = '';
  for (const ch of msg) {
    room -= jsonBytes(ch) - 2;
    if (room < 0) break;
    kept += ch;
  }
  out.msg = kept + marker(total - bytes(kept));
  return JSON.stringify(out);
}

function minimalLine(obj: Record<string, unknown>, origBytes: number): string {
  return JSON.stringify({
    ...(obj.level !== undefined ? { level: obj.level } : {}),
    ...(obj.time !== undefined ? { time: obj.time } : {}),
    msg: '<line over budget>',
    truncated: true,
    origBytes,
  });
}

/**
 * Returns `line` (one JSON object, no newline) when it has at most `maxBytes` bytes, else the
 * largest valid line that fits. Three passes, the cheapest first: cap the stack of `err` and
 * `error` to `stackFrames` frames, elide the largest other fields in one sweep (each at most
 * once, so the loop ends), then cut `msg`. The result carries `truncated: true` and `origBytes`.
 */
export function budgetLine(line: string, maxBytes: number, stackFrames: number): string {
  const origBytes = bytes(line);
  if (origBytes <= maxBytes) return line;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    parsed = undefined;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return minimalLine({}, origBytes);
  const obj = parsed as Record<string, unknown>;
  const out: Record<string, unknown> = { ...obj, truncated: true, origBytes };
  const fits = (): string | undefined => {
    const candidate = JSON.stringify(out);
    return bytes(candidate) <= maxBytes ? candidate : undefined;
  };

  let capped = false;
  for (const field of ERROR_FIELDS) {
    const value = out[field];
    if (typeof value === 'string') {
      out[field] = capStack(value, stackFrames);
      capped = true;
    } else if (value !== null && typeof value === 'object' && typeof (value as { stack?: unknown }).stack === 'string') {
      out[field] = { ...value, stack: capStack((value as { stack: string }).stack, stackFrames) };
      capped = true;
    }
  }
  if (capped) {
    const candidate = fits();
    if (candidate) return candidate;
  }

  const sweep = Object.keys(out)
    .filter((k) => !KEEP.has(k))
    .map((k) => [k, jsonBytes(out[k])] as const)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  for (const [key, size] of sweep) {
    if (size <= 2) break;
    out[key] = `<elided ${size}B>`;
    const candidate = fits();
    if (candidate) return candidate;
  }
  return cutLine(obj, origBytes, maxBytes) ?? minimalLine(obj, origBytes);
}
