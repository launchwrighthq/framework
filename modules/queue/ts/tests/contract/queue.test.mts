import type { Db } from '@launchwrighthq/db';
import { runContract } from '@launchwrighthq/kernel/testing';
import { fakeClock } from '@launchwrighthq/testing';
import { afterAll, beforeAll, describe } from 'vitest';
import { FakeQueueDriver, PostgresQueueDriver, RabbitMqQueueDriver } from '../../src/index.mts';
import { SqsQueueDriver } from '../../src/drivers/queue/sqs.mts';
import { createQueueTestDb, queueContract, queueNotifyContract } from '../../src/testing/index.mts';
import { AmqpStub } from '../support/amqp-stub.mts';
import { SqsSim } from '../support/sqs-sim.mts';

runContract(queueContract, () => new FakeQueueDriver({ clock: fakeClock() }));
runContract(queueNotifyContract, () => new FakeQueueDriver({ clock: fakeClock() }));

describe('postgres and rabbitmq drivers on PGlite', () => {
  let db: Db;
  beforeAll(async () => {
    db = await createQueueTestDb();
  });
  afterAll(async () => {
    await db.close();
  });
  runContract(queueContract, () => new PostgresQueueDriver(db, undefined, undefined, fakeClock()));
  runContract(queueContract, () => new RabbitMqQueueDriver({ url: 'amqp://stub' }, db, new AmqpStub().connect, fakeClock()));
  runContract(queueNotifyContract, () => new PostgresQueueDriver(db, undefined, undefined, fakeClock()));
  runContract(queueNotifyContract, () => new RabbitMqQueueDriver({ url: 'amqp://stub' }, db, new AmqpStub().connect, fakeClock()));
});

describe('sqs driver on an in-memory SQS behind aws-sdk-client-mock', () => {
  const sim = new SqsSim(fakeClock());
  const mock = sim.install();
  afterAll(() => mock.restore());
  const region = 'eu-central-1';
  const base = 'https://sqs.eu-central-1.amazonaws.com/000000000000';
  // A queue per case: the shared clock moves on, so the leases that an earlier case left open end.
  let n = 0;
  runContract(queueContract, () => new SqsQueueDriver({ region, queueUrl: `${base}/jobs${++n}`, deadLetterQueueUrl: `${base}/jobs${n}-dead` }, undefined, sim.clock));
  runContract(queueContract, () => new SqsQueueDriver({ region, queueUrl: `${base}/jobs${++n}.fifo`, deadLetterQueueUrl: `${base}/jobs${n}-dead.fifo` }, undefined, sim.clock));
  runContract(queueContract, () => new SqsQueueDriver({ region, queueUrl: `${base}/plain${++n}` }, undefined, sim.clock));
  runContract(queueNotifyContract, () => new SqsQueueDriver({ region, queueUrl: `${base}/notify${++n}` }, undefined, sim.clock));
});
