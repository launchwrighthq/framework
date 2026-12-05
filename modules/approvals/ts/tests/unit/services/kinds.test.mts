import { BootError, z } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { defineApprovalKind, KindRegistry, TRANSITIONS } from '../../../src/index.mts';

const schema = z.object({ text: z.string() });
const apply = () => undefined;

describe('defineApprovalKind', () => {
  it('gives a frozen kind', () => {
    const kind = defineApprovalKind({ kind: 'broadcasts.send', schema, permission: 'broadcasts.approve', apply });
    expect(kind).toMatchObject({ kind: 'broadcasts.send', permission: 'broadcasts.approve' });
    expect(Object.isFrozen(kind)).toBe(true);
  });

  it('throws BootError for a malformed name or permission', () => {
    expect(() => defineApprovalKind({ kind: 'Bad Kind', schema, permission: 'broadcasts.approve', apply })).toThrow(
      expect.objectContaining({ code: 'approvals.kind.malformed' }),
    );
    expect(() => defineApprovalKind({ kind: 'broadcasts.send', schema, permission: 'approve', apply })).toThrow(BootError);
    expect(() => defineApprovalKind({ kind: 'broadcasts.send', schema, permission: 'approve', apply })).toThrow(
      expect.objectContaining({ code: 'approvals.kind.permission' }),
    );
  });
});

describe('KindRegistry', () => {
  const send = defineApprovalKind({ kind: 'broadcasts.send', schema, permission: 'broadcasts.approve', apply });
  const bot = defineApprovalKind({ kind: 'bots.create', schema, permission: 'bots.approve', apply });

  it('lists kinds by name and accepts the same kind twice', () => {
    const registry = new KindRegistry();
    registry.register(send);
    registry.register(bot);
    registry.register(send);
    expect(registry.all().map((k) => k.kind)).toEqual(['bots.create', 'broadcasts.send']);
    expect(registry.get('bots.create')).toBe(bot);
  });

  it('refuses another kind with the same name', () => {
    const registry = new KindRegistry();
    registry.register(send);
    const twin = defineApprovalKind({ kind: 'broadcasts.send', schema, permission: 'broadcasts.approve', apply });
    expect(() => registry.register(twin)).toThrow(expect.objectContaining({ code: 'approvals.kind.exists' }));
  });

  it('throws approvals.kind.unknown for a name it does not hold', () => {
    expect(() => new KindRegistry().get('nope')).toThrow(expect.objectContaining({ code: 'approvals.kind.unknown' }));
  });
});

describe('TRANSITIONS', () => {
  it('lets a request leave pending only', () => {
    expect(TRANSITIONS).toEqual({ pending: ['approved', 'rejected', 'cancelled'], approved: [], rejected: [], cancelled: [] });
  });
});
