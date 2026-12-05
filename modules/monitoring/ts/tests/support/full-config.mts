import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MonitoringInput } from '../../src/index.mts';

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'fixtures', 'config');

/** A config with every component, receiver kind and proxy user kind. */
export function fullConfig(): MonitoringInput {
  return JSON.parse(readFileSync(join(FIXTURES, 'full-config.json'), 'utf8')) as MonitoringInput;
}

/** A value for each secrets key of the full config. Each holds `sekret`, so a test can find a leak. */
export const SECRET_VALUES: Record<string, string> = {
  MONITORING_TELEGRAM_TOKEN: '123456:sekret-telegram',
  MONITORING_SMTP_PASSWORD: 'sekret-smtp',
  MONITORING_WEBHOOK_URL: 'https://hooks.example.com/sekret-hook',
  GLITCHTIP_SECRET_KEY: 'sekret-django-key',
  GLITCHTIP_DB_PASSWORD: 'sekretdbpassword',
  GLITCHTIP_EMAIL_URL: 'smtp://u:sekret@smtp.example.com:587',
  GRAFANA_ADMIN_PASSWORD: 'sekret-grafana',
  MONITORING_OPS_HASH: '$2a$14$sekretopshashsekretopshashsekretopshashsekretopsha',
  MONITORING_API_HASH: '$2a$14$sekretapihashsekretapihashsekretapihashsekretapiha',
};
