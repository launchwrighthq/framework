import { connect } from 'amqplib';
import { describe, expect, it, onTestFinished } from 'vitest';
import { deleteRabbitVhost, rabbitTestUrl, rabbitVhost } from '../../../src/testing/services.mts';

describe('rabbitTestUrl', () => {
  it('creates one vhost per run and worker', async () => {
    const url = await rabbitTestUrl();
    onTestFinished(() => deleteRabbitVhost(rabbitVhost()));
    expect(decodeURIComponent(new URL(url).pathname)).toBe(`/${rabbitVhost()}`);
    const conn = await connect(url);
    try {
      const channel = await conn.createChannel();
      expect((await channel.assertQueue('lw.test.queue', { exclusive: true })).queue).toBe('lw.test.queue');
    } finally {
      await conn.close();
    }
  });

  it('gives the same vhost on a second call', async () => {
    const first = await rabbitTestUrl();
    onTestFinished(() => deleteRabbitVhost(rabbitVhost()));
    expect(await rabbitTestUrl()).toBe(first);
  });
});
