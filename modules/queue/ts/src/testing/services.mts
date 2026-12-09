// The queue services of a test worker: the Redis index of the worker for the wake
// messages of bullmq, and one RabbitMQ vhost per run and worker, `lwt_<run>_w<N>`. `lw test gc` deletes the
// vhosts of runs that ended.
import { request } from 'node:http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { redisTestUrl, workerNumber } from '@launchwrighthq/kernel/testing';

export { redisTestUrl };

/**
 * The run of this test process: `LW_TEST_RUN_ID` (set by `lw test` to `p<its pid>`), else
 * `p<parent pid>`, the runner that started this worker.
 */
function runId(env: Record<string, string | undefined>): string {
  const run = env.LW_TEST_RUN_ID || `p${process.ppid}`;
  if (!/^p\d+$/.test(run)) throw new LaunchwrightError('testing.services', `LW_TEST_RUN_ID is "${run}", not p<pid>. lw test sets it; do not set it by hand.`);
  return run;
}

/** The vhost of this run and worker: `lwt_<run>_w<N>`. */
export function rabbitVhost(env: Record<string, string | undefined> = process.env): string {
  return `lwt_${runId(env)}_w${workerNumber(env)}`;
}

function required(env: Record<string, string | undefined>, key: string): URL {
  const value = env[key];
  if (!value) {
    throw new LaunchwrightError(
      'testing.services',
      `${key} is not set. Run the tests with lw test: it starts the RabbitMQ that the installed modules need and sets the URL.`,
    );
  }
  return new URL(value);
}

/**
 * Calls the RabbitMQ management API. The user and password come from the URL, as a Basic header.
 * `node:http` without an agent closes the socket after the answer: no keep-alive timer stays open
 * after a test.
 */
async function management(env: Record<string, string | undefined>, method: string, path: string, body?: object): Promise<void> {
  const api = required(env, 'LW_TEST_RABBITMQ_API_URL');
  const auth = `${decodeURIComponent(api.username)}:${decodeURIComponent(api.password)}`;
  const text = body ? JSON.stringify(body) : '';
  const answer = await new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = request(
      { host: api.hostname, port: api.port, path: `/api/${path}`, method, auth, agent: false, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } },
      (res) => {
        let out = '';
        res.on('data', (chunk: Buffer) => (out += chunk.toString()));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: out }));
        res.on('error', reject);
      },
    );
    req.on('error', (cause) =>
      reject(new LaunchwrightError('testing.services', 'Cannot reach the RabbitMQ management API. Run lw test services up, then lw test services status.', { cause })),
    );
    req.end(text);
  });
  const ok = answer.status >= 200 && answer.status < 300;
  if (!ok && !(method === 'DELETE' && answer.status === 404)) {
    throw new LaunchwrightError('testing.services', `RabbitMQ ${method} /api/${path} answered ${answer.status}: ${answer.text}`, { context: { status: answer.status } });
  }
}

/** Creates the vhost of this run and worker when it does not exist, and gives its AMQP URL. */
export async function rabbitTestUrl(env: Record<string, string | undefined> = process.env): Promise<string> {
  const amqp = required(env, 'LW_TEST_RABBITMQ_URL');
  const vhost = rabbitVhost(env);
  await management(env, 'PUT', `vhosts/${encodeURIComponent(vhost)}`);
  await management(env, 'PUT', `permissions/${encodeURIComponent(vhost)}/${encodeURIComponent(decodeURIComponent(amqp.username))}`, {
    configure: '.*',
    write: '.*',
    read: '.*',
  });
  amqp.pathname = `/${encodeURIComponent(vhost)}`;
  return amqp.toString();
}

/** Deletes a test vhost. A missing vhost is not an error. */
export async function deleteRabbitVhost(vhost: string, env: Record<string, string | undefined> = process.env): Promise<void> {
  await management(env, 'DELETE', `vhosts/${encodeURIComponent(vhost)}`);
}
