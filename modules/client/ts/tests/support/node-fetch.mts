// A fetch over node:http with no keep-alive agent. The global fetch keeps an undici timer for
// about one second after a call, and the teardown guard would charge it to the test.
import { request } from 'node:http';

export const nodeFetch: typeof fetch = (input, init = {}) =>
  new Promise<Response>((resolve, reject) => {
    const req = request(String(input), { method: init.method ?? 'GET', headers: init.headers as Record<string, string>, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve(new Response(Buffer.concat(chunks).toString('utf8'), { status: res.statusCode ?? 500 })));
    });
    req.on('error', reject);
    req.end(typeof init.body === 'string' ? init.body : undefined);
  });
