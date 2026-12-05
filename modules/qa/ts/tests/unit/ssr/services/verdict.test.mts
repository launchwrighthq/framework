import { describe, expect, it } from 'vitest';
import { MAX_DIFF_RATIO, type ProbeFacts, verdictOf } from '../../../../src/ssr/services/verdict.mts';

const clean: ProbeFacts = { diffRatio: 0, removedNodes: 0, consoleErrors: [], resized: [] };

describe('verdictOf', () => {
  it('passes a URL at exactly the pixel limit of 0.1 %', () => {
    expect(verdictOf({ ...clean, diffRatio: MAX_DIFF_RATIO })).toEqual({ pass: true, reasons: [] });
  });

  it('fails a URL above the pixel limit and names the share', () => {
    expect(verdictOf({ ...clean, diffRatio: 0.02 })).toEqual({ pass: false, reasons: ['pixels: 2.000 % differ, the limit is 0.100 %'] });
  });

  it('fails a URL whose hydration removed one node', () => {
    expect(verdictOf({ ...clean, removedNodes: 1 }).reasons).toEqual(['hydration removed 1 node(s) from #app']);
  });

  it('fails a URL with a console error and quotes the first one', () => {
    expect(verdictOf({ ...clean, consoleErrors: ['boom', 'bang'] }).reasons).toEqual(['console: 2 error(s), first: boom']);
  });

  it('fails a URL whose ClientOnly box changed size at mount', () => {
    const resized = [{ index: 0, before: { width: 100, height: 40 }, after: { width: 100, height: 80 } }];
    expect(verdictOf({ ...clean, resized }).reasons).toEqual(['ClientOnly box 0 changed size at mount: 100x40 to 100x80']);
  });

  it('fails a Mini App URL whose sign-in moved a box outside SessionGate', () => {
    expect(verdictOf({ ...clean, moved: 2 }).reasons).toEqual(['sign-in moved 2 box(es) outside SessionGate']);
    expect(verdictOf({ ...clean, moved: 0 }).pass).toBe(true);
  });

  it('gives one reason for each broken rule', () => {
    expect(verdictOf({ diffRatio: 0.5, removedNodes: 3, consoleErrors: ['x'], resized: [] }).reasons).toHaveLength(3);
  });
});
