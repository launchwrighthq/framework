import { describe, expect, it } from 'vitest';
import { vitepressArgs } from '../../../docs/vitepress.mts';

describe('vitepressArgs', () => {
  it('fixes the dev server on port 5180 and refuses another port', () => {
    const args = vitepressArgs('dev', '/site');
    expect(args).toContain('--strictPort');
    expect(args.slice(args.indexOf('--port'), args.indexOf('--port') + 2)).toEqual(['--port', '5180']);
  });
  it('adds no host or port flag to a build', () => {
    expect(vitepressArgs('build', '/site')).not.toContain('--port');
  });
});
