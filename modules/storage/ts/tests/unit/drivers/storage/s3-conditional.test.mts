// No aws-sdk-client-mock here: the S3 client runs its real serializer and error parser on the
// answers of fixtures/s3/conditional-put.json.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { S3StorageDriver } from '../../../../src/drivers/storage/s3.mts';

interface Answer {
  status: number;
  headers: Record<string, string>;
  body: string;
}

const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', '..', 'fixtures', 's3', 'conditional-put.json'), 'utf8')) as Record<'created' | 'preconditionFailed' | 'conditionalConflict', Answer>;
const CFG = { bucket: 'runs', region: 'eu-central-1', endpoint: 'https://s3.eu-central-1.amazonaws.com', forcePathStyle: true, accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret-for-tests' };

interface SentRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
}

/** An S3 client whose HTTP handler records each request and gives the fixture answers in order. */
function clientAnswering(answers: Answer[]): { client: S3Client; sent: SentRequest[] } {
  const sent: SentRequest[] = [];
  const handler = {
    async handle(request: SentRequest) {
      sent.push({ method: request.method, path: request.path, headers: request.headers });
      const answer = answers[sent.length - 1] ?? FIXTURE.preconditionFailed;
      return { response: { statusCode: answer.status, headers: answer.headers, body: Readable.from([Buffer.from(answer.body)]) } };
    },
  };
  const client = new S3Client({ region: CFG.region, endpoint: CFG.endpoint, forcePathStyle: true, credentials: { accessKeyId: CFG.accessKeyId, secretAccessKey: CFG.secretAccessKey }, requestHandler: handler });
  return { client, sent };
}

describe('S3StorageDriver put with ifAbsent', () => {
  it('sends If-None-Match star in one PutObject', async () => {
    const { client, sent } = clientAnswering([FIXTURE.created]);
    await new S3StorageDriver(CFG, { client }).put('prod/lock.json', Readable.from([Buffer.from('{"run":"r-1"}')]), { ifAbsent: true });
    expect(sent.map((r) => [r.method, r.path, r.headers['if-none-match']])).toEqual([['PUT', '/runs/prod/lock.json', '*']]);
  });

  it('turns the 412 of an existing key into storage.exists', async () => {
    const { client } = clientAnswering([FIXTURE.preconditionFailed]);
    await expect(new S3StorageDriver(CFG, { client }).put('prod/lock.json', 'x', { ifAbsent: true })).rejects.toMatchObject({
      code: 'storage.exists',
      context: { key: 'prod/lock.json', driver: 's3' },
    });
  });

  it('turns the 409 of a conditional write in flight into storage.exists', async () => {
    const { client } = clientAnswering([FIXTURE.conditionalConflict]);
    await expect(new S3StorageDriver(CFG, { client }).put('prod/lock.json', 'x', { ifAbsent: true })).rejects.toMatchObject({
      code: 'storage.exists',
      context: { key: 'prod/lock.json', driver: 's3' },
    });
  });

  it('keeps a 412 without ifAbsent as storage.s3.request', async () => {
    const { client } = clientAnswering([FIXTURE.preconditionFailed]);
    await expect(new S3StorageDriver(CFG, { client }).put('prod/lock.json', 'x')).rejects.toMatchObject({
      code: 'storage.s3.request',
      context: { status: 412 },
    });
  });
});
