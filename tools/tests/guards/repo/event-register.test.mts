import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkEvents, emittedEvents } from '../../../repo/event-register.mts';
import { ROOT } from '../../../repo/framework-config.mts';

const PLANTED = join(ROOT, 'tools', 'fixtures', 'event-register', 'planted');

describe('checkEvents', () => {
  it('fails on each planted name that the register does not list, and on each constant out of style', () => {
    expect(checkEvents(PLANTED)).toEqual([
      'modules/demo/ts/src/events.mts:6 "demo.item_moved": not in contracts/events/demo.json; add it with its payload schema',
      'modules/demo/ts/src/events.mts:6 ITEM_MOVED: a TS event constant is camelCase',
      'modules/demo/ts/src/events.mts:7 "other.item_sold": not in contracts/events/other.json; add it with its payload schema',
      'modules/demo/ts/src/events.mts:7 "other.item_sold": a module emits only names that start with "demo."',
      'modules/demo/ts/src/services/store.mts:7 "demo.item_renamed": not in contracts/events/demo.json; add it with its payload schema',
      'modules/demo/py/src/launchwright/demo/events.py:5 item_created: a Python event constant is UPPER_SNAKE',
      'contracts/events/demo.json: "demo.item_archived" is emitted by no source; delete the entry',
    ]);
  });

  it('finds every emitted framework event in the register with one naming style', () => {
    expect(checkEvents(ROOT)).toEqual([]);
  });
});

describe('emittedEvents', () => {
  it('reads definitions, outbox writes and Python definitions of the tree', () => {
    const found = emittedEvents(ROOT).map((e) => `${e.file.split('/')[2]} ${e.name}`);
    expect(found).toEqual(expect.arrayContaining(['ts auth.user_created', 'ts queue.effect.escalated', 'ts queue.dispatch', 'py queue.effect.escalated', 'ts rbac.role_assigned']));
  });
});
