import { describe, expect, it } from 'vitest';
import { scopeOrder } from '../../../src/index.mts';
import { candidateSlots, keyScopeProblem } from '../../../src/services/scopes.mts';
import { CUSTOM_SCOPES, PRECEDENCE } from '../../support/scoped.mts';

const codeOf = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
};

describe('scopeOrder', () => {
  it('pins the default order: machine, each custom scope, tenant, then global', () => {
    expect(scopeOrder()).toEqual({ custom: [], order: ['machine', 'tenant', 'global'] });
    expect(scopeOrder(CUSTOM_SCOPES)).toEqual({ custom: ['account', 'group'], order: ['machine', 'account', 'group', 'tenant', 'global'] });
  });

  it('keeps the order of config.precedence and puts a missing tenant just before global', () => {
    expect(scopeOrder(CUSTOM_SCOPES, PRECEDENCE)).toEqual({ custom: ['account', 'group'], order: ['account', 'group', 'machine', 'tenant', 'global'] });
    expect(scopeOrder(CUSTOM_SCOPES, ['tenant', 'group', 'machine', 'account', 'global']).order).toEqual(['tenant', 'group', 'machine', 'account', 'global']);
  });

  it('takes the custom scopes from config.precedence alone', () => {
    expect(scopeOrder([], ['group', 'account', 'machine', 'global'])).toEqual({ custom: ['group', 'account'], order: ['group', 'account', 'machine', 'tenant', 'global'] });
  });

  it('refuses a duplicate, a missing machine, a last scope other than global and other custom scopes', () => {
    expect(codeOf(() => scopeOrder([], ['account', 'account', 'machine', 'global']))).toBe('config.precedence.invalid');
    expect(codeOf(() => scopeOrder([], ['account', 'global']))).toBe('config.precedence.invalid');
    expect(codeOf(() => scopeOrder([], ['global', 'machine']))).toBe('config.precedence.invalid');
    expect(codeOf(() => scopeOrder(['account'], PRECEDENCE))).toBe('config.precedence.invalid');
  });

  it('refuses a custom scope that is built in or not a lower case name', () => {
    expect(codeOf(() => scopeOrder(['tenant']))).toBe('config.scope.invalid');
    expect(codeOf(() => scopeOrder(['Account']))).toBe('config.scope.invalid');
    expect(codeOf(() => scopeOrder([], ['Group', 'machine', 'global']))).toBe('config.scope.invalid');
  });
});

describe('candidateSlots', () => {
  it('gives the slots of the scopes that the key takes and the read names, in order', () => {
    const read = { tenantId: 't1', scopeIds: { account: 'a1', group: 'g1' } };
    expect(candidateSlots(PRECEDENCE, ['account', 'group'], 'm1', read)).toEqual(['account:a1', 'group:g1', 'machine:m1', 'global:']);
    expect(candidateSlots(PRECEDENCE, ['group'], 'm1', read)).toEqual(['group:g1', 'machine:m1', 'global:']);
    expect(candidateSlots(['machine', 'account', 'tenant', 'global'], ['account', 'tenant'], 'm1', { tenantId: 't1' })).toEqual(['machine:m1', 'tenant:t1', 'global:']);
  });
});

describe('keyScopeProblem', () => {
  it('refuses global, machine and a name that is not lower case', () => {
    expect(keyScopeProblem('account')).toBeUndefined();
    expect(keyScopeProblem('tenant')).toBeUndefined();
    expect(keyScopeProblem('global')).toMatch(/applies to every key/);
    expect(keyScopeProblem('machine')).toMatch(/applies to every key/);
    expect(keyScopeProblem('Group')).toMatch(/is not a scope name/);
  });
});
