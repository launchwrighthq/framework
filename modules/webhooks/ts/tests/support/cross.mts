// The TS half of the cross-language test (modules/webhooks/py/tests/integration/test_cross_language.py).
// Usage: node --import tsx cross.mts sign   reads JSON requests on stdin, prints headers
// It prints one JSON line. A body travels as base64, so its exact bytes cross the boundary.
import { lwSignatureHeader } from '../../src/index.mts';

interface SignRequest {
  secret: string;
  timestamp: number;
  deliveryId: string;
  body: string;
}

async function stdin(): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const bytes = (b64: string) => new Uint8Array(Buffer.from(b64, 'base64'));
const [command] = process.argv.slice(2);

if (command !== 'sign') throw new Error(`unknown command ${command}`);
const requests = (await stdin()) as SignRequest[];
const out = requests.map((r) => lwSignatureHeader(r.secret, r.timestamp, r.deliveryId, bytes(r.body)));
process.stdout.write(`${JSON.stringify(out)}\n`);
