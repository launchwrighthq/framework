import { describe, expect, it } from 'vitest';
import { stampArgsOf } from '../../../src/services/image-stamp.mts';

describe('stampArgsOf', () => {
  it('finds the stamp args of ARG lines, with a default, several names on a line and any case', () => {
    const dockerfile = 'FROM node:22\nARG LW_VERSION LW_RELEASE=dev\n  arg LW_COMMIT\nARG LW_BUILT_AT\n';
    expect(stampArgsOf(dockerfile)).toEqual(['LW_VERSION', 'LW_RELEASE', 'LW_COMMIT', 'LW_BUILT_AT']);
  });

  it('finds none in a comment, an ENV line, a longer name or a Dockerfile with no ARG', () => {
    const dockerfile = 'FROM node:22\n# ARG LW_RELEASE\nENV LW_COMMIT=x\nARG LW_RELEASE_CHANNEL\nARG LW_APP_PATH\n';
    expect(stampArgsOf(dockerfile)).toEqual([]);
    expect(stampArgsOf('FROM nginx:1\n')).toEqual([]);
  });
});
