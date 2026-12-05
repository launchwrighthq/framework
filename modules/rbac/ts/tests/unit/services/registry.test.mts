import { BootError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { assertKnown, createPermissionRegistry, definePermissions, isPermissionSet, rbacPermissions } from '../../../src/index.mts';

describe('definePermissions', () => {
  it('makes one leaf area.verb per verb, without repeats', () => {
    const set = definePermissions('notes', ['read', 'write', 'read']);
    expect(set.area).toBe('notes');
    expect(set.leaves).toEqual(['notes.read', 'notes.write']);
    expect(isPermissionSet(set)).toBe(true);
    expect(isPermissionSet({ area: 'x', leaves: ['x.read'] })).toBe(false);
  });

  it('accepts an area with dots', () => {
    expect(definePermissions('support.tickets', ['read']).leaves).toEqual(['support.tickets.read']);
  });

  it.each([
    ['Notes', ['read']],
    ['notes', ['Read']],
    ['notes', ['re.ad']],
    ['notes', ['']],
    ['', ['read']],
    ['notes', []],
  ])('throws BootError rbac.permission.malformed for area %j and verbs %j', (area, verbs) => {
    expect(() => definePermissions(area, verbs)).toThrow(BootError);
    expect(() => definePermissions(area, verbs)).toThrow(expect.objectContaining({ code: 'rbac.permission.malformed' }));
  });
});

describe('PermissionRegistry', () => {
  it('holds the leaves of every set, sorted', () => {
    const registry = createPermissionRegistry([rbacPermissions, definePermissions('notes', ['write', 'read'])]);
    expect(registry.all()).toEqual(['notes.read', 'notes.write', 'roles.assign', 'roles.read', 'roles.write']);
    expect(registry.has('notes.read')).toBe(true);
    expect(registry.has('notes.publish')).toBe(false);
  });

  it('accepts the same leaf from two sets', () => {
    const registry = createPermissionRegistry();
    registry.register(definePermissions('notes', ['read']));
    registry.register(definePermissions('notes', ['read', 'write']));
    expect(registry.all()).toEqual(['notes.read', 'notes.write']);
  });

  it('throws BootError for a malformed leaf in a hand-built set and adds none of its leaves', () => {
    const registry = createPermissionRegistry();
    const forged = { ...definePermissions('notes', ['read']), leaves: ['notes.read', 'nodot'] };
    expect(() => registry.register(forged)).toThrow(BootError);
    expect(registry.all()).toEqual([]);
  });

  it('assertKnown throws rbac.permission.unknown and names each unknown leaf', () => {
    const registry = createPermissionRegistry([rbacPermissions]);
    expect(() => assertKnown(registry, ['roles.read'])).not.toThrow();
    expect(() => assertKnown(registry, ['roles.read', 'roles.delete', 'x.y'])).toThrow(
      expect.objectContaining({ code: 'rbac.permission.unknown', context: { unknown: ['roles.delete', 'x.y'] } }),
    );
  });
});
