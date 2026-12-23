// The SQL that a migration runs by hand, on the default table names. The merged schema carries no
// index on an expression.

/** The indexes that find the accounts of one IP. `referrals` counts these accounts at a sign-up that shares an IP with the inviter. */
export const DEVICE_IP_INDEXES_SQL = `CREATE INDEX IF NOT EXISTS auth_devices_first_ip ON auth_devices (tenant_id, (first_place->>'ip'), user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS auth_devices_last_ip ON auth_devices (tenant_id, (last_place->>'ip'), user_id) WHERE user_id IS NOT NULL;`;
