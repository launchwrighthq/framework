import { describe, expect, it } from 'vitest';
import { type StepFacts, stepState } from '../../../src/services/step-state.mts';

const states = (facts: StepFacts): string[] => [0, 1, 2].map((i) => stepState(i, facts));

describe('stepState', () => {
  it('counts every step before the current one as done, unless the caller names the done steps', () => {
    expect(states({ current: 1 })).toEqual(['done', 'current', 'waiting']);
    expect(states({ current: 1, done: [2] })).toEqual(['waiting', 'current', 'done']);
  });

  it('puts a failure over the current step, and the current step over done', () => {
    expect(states({ current: 1, done: [0, 1], running: true })).toEqual(['done', 'running', 'waiting']);
    expect(states({ current: 1, running: true, failed: { 1: 'No' } })).toEqual(['done', 'failed', 'waiting']);
  });
});
