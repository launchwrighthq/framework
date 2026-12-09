// The local interface of the optional peer `audit` of abuse. The typecheck assigns the real audit
// module to it, so an audit change that breaks abuse fails the gate.
import { describe, expect, it } from 'vitest';
import type { AuditPeer } from '../../../src/services/peers.mts';

describe('the optional peer interface of abuse', () => {
  it('matches the real audit module with AuditPeer', async () => {
    const audit: AuditPeer = await import('@launchwrighthq/audit');
    expect(audit.AUDIT.name).toBe('audit');
  });
});
