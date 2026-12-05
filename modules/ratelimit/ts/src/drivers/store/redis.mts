import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { Redis } from 'ioredis';
import { ALGORITHM_TAG, type BucketState, keepMs, refillPerMs, type Step, type StepResult, windowStart } from '../../services/algorithm.mts';
import { factsText } from '../../services/facts.mts';
import { RATE_STORE_SPEC_VERSION, type RateStoreDriver, type StoredBucket } from './contract.mts';

/** Config of the `redis` store: `ratelimit.drivers.redis`. */
export const redisStoreConfig = z.strictObject({
  /** The connection URL, for example `redis://127.0.0.1:6379/0`. Required. */
  url: z.string().min(1),
  /** A prefix for every key, so that apps can share one Redis. */
  prefix: z.string().default(''),
  /** A slower command fails, and the policy's `onStoreError` rule decides. */
  commandTimeoutMs: z.number().int().positive().default(500),
  connectTimeoutMs: z.number().int().positive().default(2_000),
});

/**
 * One step of a bucket in a Redis hash (`c`, `p`, `s`), atomic in Redis. The steps are those of
 * `services/algorithm.mts`. The Python store runs the same script text.
 * KEYS[1] = bucket key. ARGV = tag (fw, sw, tb), limit, windowMs, capacity, cost, now, keepMs,
 * the window start of `now`, and `windowMs - (now - window start)`. The caller computes the last
 * two, so the script needs no integer math (some Lua engines have 32-bit integers).
 * Returns { ok, count, prev, start } with the numbers as text, because Redis cuts a Lua float.
 */
export const TAKE_SCRIPT = `
local tag = ARGV[1]
local limit = tonumber(ARGV[2])
local w = tonumber(ARGV[3])
local cap = tonumber(ARGV[4])
local cost = tonumber(ARGV[5])
local now = tonumber(ARGV[6])
local keep = tonumber(ARGV[7])
local ws = tonumber(ARGV[8])
local fade = tonumber(ARGV[9])
local h = redis.call('HMGET', KEYS[1], 'c', 'p', 's')
local c = tonumber(h[1])
local p = tonumber(h[2]) or 0
local s = tonumber(h[3])
local ok = 0
if tag == 'tb' then
  local rate = limit / w
  if c == nil or s == nil then c = cap else c = math.min(cap, c + math.max(0, now - s) * rate) end
  if c >= cost then
    c = c - cost
    ok = 1
  end
  p = 0
  s = now
else
  if c == nil or s == nil then
    c = 0
    p = 0
  elseif s == ws then
    -- the current window: keep c and p
  elseif s == ws - w then
    p = c
    c = 0
  else
    c = 0
    p = 0
  end
  if tag == 'fw' then p = 0 end
  local used = c
  if tag == 'sw' then used = p * fade / w + c end
  if used + cost <= limit then
    c = c + cost
    ok = 1
  end
  s = ws
end
redis.call('HSET', KEYS[1], 'c', tostring(c), 'p', tostring(p), 's', tostring(s))
redis.call('PEXPIRE', KEYS[1], keep)
return { ok, tostring(c), tostring(p), tostring(s) }
`;

/**
 * The give-back of a passed take, atomic in Redis. KEYS[1] = bucket key. ARGV = tag, cost, the
 * window start of the take, capacity, refill per millisecond, now. A window loses `cost` only while
 * the hash is in that window. A token bucket gets its refill and `cost` tokens, up to capacity.
 * Returns 1 when it gave the cost back, else 0.
 */
export const REFUND_SCRIPT = `
local tag = ARGV[1]
local cost = tonumber(ARGV[2])
local start = tonumber(ARGV[3])
local cap = tonumber(ARGV[4])
local rate = tonumber(ARGV[5])
local now = tonumber(ARGV[6])
local h = redis.call('HMGET', KEYS[1], 'c', 's')
local c = tonumber(h[1])
local s = tonumber(h[2])
if c == nil or s == nil then return 0 end
if tag == 'tb' then
  c = math.min(cap, c + math.max(0, now - s) * rate + cost)
  redis.call('HSET', KEYS[1], 'c', tostring(c), 's', tostring(now))
  return 1
end
if s ~= start then return 0 end
redis.call('HSET', KEYS[1], 'c', tostring(math.max(0, c - cost)))
return 1
`;

const SCAN_COUNT = 500;

function stateOf(fields: Record<string, string>): BucketState | undefined {
  if (fields.c === undefined || fields.s === undefined) return undefined;
  return { count: Number(fields.c), prev: Number(fields.p ?? 0), start: Number(fields.s) };
}

/**
 * Buckets in Redis hashes through ioredis 5. One Lua script per take, so parallel takes on one key
 * never pass more than the limit. The client connects at the first command and fails a command
 * after `commandTimeoutMs`.
 */
export class RedisRateStoreDriver extends BaseDriver implements RateStoreDriver {
  readonly client: Redis;
  private readonly prefix: string;
  /** The last connection error that the client reported. */
  lastError: Error | undefined;

  /** `client` replaces the client that the store builds from `url`, for example in tests. */
  constructor(cfg: Record<string, unknown>, client?: Redis) {
    super('redis', RATE_STORE_SPEC_VERSION, ['fixed-window', 'sliding-window', 'token-bucket', 'list', 'shared', 'refund']);
    const c = redisStoreConfig.parse(cfg);
    this.prefix = c.prefix;
    this.client =
      client ??
      new Redis(c.url, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        commandTimeout: c.commandTimeoutMs,
        connectTimeout: c.connectTimeoutMs,
        retryStrategy: (times) => Math.min(times * 200, 2_000),
      });
    this.client.on('error', (err: Error) => {
      this.lastError = err;
    });
  }

  async take(key: string, s: Step, now: number): Promise<StepResult> {
    const ws = windowStart(now, s.windowMs);
    const keep = Math.max(1, Math.ceil(keepMs(s, now)));
    const args = [ALGORITHM_TAG[s.algorithm], s.limit, s.windowMs, s.capacity, s.cost, now, keep, ws, s.windowMs - (now - ws)];
    const reply = (await this.run('take', () => this.client.eval(TAKE_SCRIPT, 1, this.prefix + key, ...args))) as [number, string, string, string];
    return { ok: Number(reply[0]) === 1, state: { count: Number(reply[1]), prev: Number(reply[2]), start: Number(reply[3]) } };
  }

  async refund(key: string, s: Step, start: number, now: number): Promise<boolean> {
    const args = [ALGORITHM_TAG[s.algorithm], s.cost, start, s.capacity, refillPerMs(s), now];
    return Number(await this.run('refund', () => this.client.eval(REFUND_SCRIPT, 1, this.prefix + key, ...args))) === 1;
  }

  async peek(key: string, _s: Step, _now: number): Promise<BucketState | undefined> {
    return stateOf(await this.run('peek', () => this.client.hgetall(this.prefix + key)));
  }

  async reset(key: string): Promise<void> {
    await this.run('reset', () => this.client.del(this.prefix + key));
  }

  async list(prefix: string, limit: number, _now: number): Promise<StoredBucket[]> {
    const full = this.prefix + prefix;
    const pattern = `${full.split(/[\\*?[\]]/, 1)[0] ?? ''}*`;
    return this.run('list', async () => {
      const out: StoredBucket[] = [];
      let cursor = '0';
      do {
        const [next, found] = await this.client.scan(cursor, 'MATCH', pattern, 'COUNT', SCAN_COUNT);
        cursor = next;
        for (const k of found) {
          if (!k.startsWith(full) || out.length >= limit) continue;
          const state = stateOf(await this.client.hgetall(k));
          if (state !== undefined) out.push({ key: k.slice(this.prefix.length), state });
        }
      } while (cursor !== '0' && out.length < limit);
      return out.sort((a, b) => a.key.localeCompare(b.key));
    });
  }

  async close(): Promise<void> {
    if (this.client.status === 'end') return;
    if (this.client.status === 'wait') {
      this.client.disconnect();
      return;
    }
    await this.client.quit();
  }

  private async run<T>(op: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (cause) {
      throw new LaunchwrightError('ratelimit.store.redis', `Redis rate store ${op} failed (${factsText(cause)}).`, {
        cause,
        context: { op },
      });
    }
  }
}
