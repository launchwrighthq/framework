import { describe, expect, it } from 'vitest';
import { opsStatusConfig } from '../../../../src/status/config.mts';
import { statusAppConfig } from '../../../../src/status/services/app-env.mts';

const ENV = { STATUS_HOME_CHAT_ID: '-1001234567890', STATUS_OWNERS: '101, 202', STATUS_APP_URL: 'https://status.example.test' };

describe('statusAppConfig', () => {
  it('gives a section with the Worker key and the Alertmanager token as secret references', () => {
    expect(opsStatusConfig.parse(statusAppConfig(ENV))).toMatchObject({
      chatId: '-1001234567890',
      owners: [101, 202],
      appUrl: 'https://status.example.test',
      botToken: { secret: 'STATUS_BOT_TOKEN' },
      edge: { secret: { secret: 'STATUS_EDGE_SECRET' } },
      alertmanager: { token: { secret: 'STATUS_ALERTMANAGER_TOKEN' } },
    });
  });

  it('leaves out the owners and the URL when their keys are empty', () => {
    const section = statusAppConfig({ STATUS_HOME_CHAT_ID: '@alerts', STATUS_OWNERS: '', STATUS_APP_URL: '' });
    expect(Object.keys(section).sort()).toEqual(['alertmanager', 'botToken', 'chatId', 'edge']);
  });
});
