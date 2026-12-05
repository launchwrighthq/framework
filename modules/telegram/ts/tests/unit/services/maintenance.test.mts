// The maintenance switch: while the flag is on, the middleware drops a
// non-admin update with a notice and lets an admin through.
import { describe, expect, it } from 'vitest';
import { defineFeature } from '../../../src/engine/services/feature.mts';
import { maintenanceFeature, StateMaintenanceFlag } from '../../../src/services/maintenance.mts';
import { makeUpdate } from '../../../src/testing/index.mts';
import { ADMIN_ID, BOT_A, harness } from '../../support/harness.mts';

const NOTICE = 'Down for maintenance.';
const DICT = { en: { 'telegram.maintenance.notice': NOTICE } };

/** A feature with a `/echo` command that replies `ok`, to see whether an update reaches a handler. */
const echo = defineFeature({
  name: 'echo',
  commands: {
    async echo(ctx) {
      await ctx.reply('ok');
    },
  },
});

function setup() {
  const h = harness({ dict: DICT });
  const flag = new StateMaintenanceFlag(h.state);
  h.features.add(maintenanceFeature({ flag, admin: { roles: ['admin'] } }), echo);
  return { h, flag };
}

const adminUpdate = () => makeUpdate.message('/echo', { from: { id: ADMIN_ID, is_bot: false, first_name: 'Admin' } });
const lastText = (h: ReturnType<typeof harness>) => (h.api.callsOf('sendMessage').at(-1) as { text: string }).text;

describe('maintenanceFeature', () => {
  it('drops a non-admin update with the maintenance notice', async () => {
    const { h, flag } = setup();
    await flag.set(true);
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.message('/echo'));
    expect(h.api.callsOf('sendMessage')).toHaveLength(1);
    expect(lastText(h)).toBe(NOTICE);
  });

  it('passes an admin update while maintenance is on', async () => {
    const { h, flag } = setup();
    await flag.set(true);
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, adminUpdate());
    expect(lastText(h)).toBe('ok');
  });

  it('passes every update when maintenance is off', async () => {
    const { h } = setup();
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.message('/echo'));
    expect(lastText(h)).toBe('ok');
  });
});
