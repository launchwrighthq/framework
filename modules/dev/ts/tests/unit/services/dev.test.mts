import { describe, expect, it } from 'vitest';
import { tunnelEnv } from '../../../src/index.mts';

describe('tunnelEnv', () => {
  it('gives a dotted or dashed surface a shell name', () => {
    const env = tunnelEnv({ 'reports.broker': 'https://a.test', 'admin-ui': 'https://b.test:8443' });
    expect(env).toEqual({
      LW_TUNNEL_URL_REPORTS_BROKER: 'https://a.test',
      LW_TUNNEL_URL_ADMIN_UI: 'https://b.test:8443',
      LW_TUNNEL_HOSTS: 'a.test,b.test:8443',
    });
    for (const key of Object.keys(env)) expect(key).toMatch(/^[A-Z_][A-Z0-9_]*$/);
  });
});
