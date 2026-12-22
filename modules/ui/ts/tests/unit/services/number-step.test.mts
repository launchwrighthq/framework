import { describe, expect, it } from 'vitest';
import { canStep, numberInputMode, stepNumber, stepOfKey } from '../../../src/services/number-step.mts';

describe('stepNumber', () => {
  it('adds decimal steps without a rounding error', () => {
    expect([stepNumber('0.1', 1, { step: 0.2 }), stepNumber('1.5', 1, { step: 0.5 }), stepNumber('0', 1, { step: 1e-7 })]).toEqual(['0.3', '2', '1e-7']);
  });

  it('brings a value outside the limits back to the nearest limit', () => {
    expect([stepNumber('120', -1, { max: 10 }), stepNumber('-5', 1, { min: 1 })]).toEqual(['10', '1']);
  });

  it('counts an empty text as 0', () => {
    expect([stepNumber('', 1, {}), stepNumber('', 1, { min: 5 })]).toEqual(['1', '5']);
  });
});

describe('canStep', () => {
  it('is false at the limit of the direction only', () => {
    expect([canStep('1', -1, { min: 1 }), canStep('1', 1, { min: 1 }), canStep('9', 1, { max: 9 }), canStep('', -1, { min: 1 })]).toEqual([false, true, false, true]);
  });
});

describe('stepOfKey', () => {
  it('leaves a value above the maximum as it is on Arrow Up', () => {
    expect([stepOfKey('ArrowUp', '120', { max: 10 }), stepOfKey('PageUp', '1', {}), stepOfKey('Home', '1', {})]).toEqual(['120', '11', undefined]);
  });
});

describe('numberInputMode', () => {
  it('gives the digit pad to whole numbers from 0 only', () => {
    expect([numberInputMode({ min: 0 }), numberInputMode({ min: 0, step: 0.5 }), numberInputMode({ min: -1 }), numberInputMode({})]).toEqual(['numeric', 'decimal', undefined, undefined]);
  });
});
