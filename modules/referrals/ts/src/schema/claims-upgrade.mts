// The SQL that a migration runs by hand on a database with claims, on the default table names.

/**
 * Starts the claim window again for each claim that a person released before the column `released_at`
 * existed: a pending claim with fraud signals was held first. Without the time, the window counts
 * from the sign-up, and an old claim earns nothing.
 */
export const RELEASED_CLAIMS_SQL = `UPDATE referrals_claims SET released_at = now()
WHERE state = 'pending' AND released_at IS NULL AND jsonb_array_length(signals) > 0;`;
