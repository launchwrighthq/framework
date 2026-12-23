// The SQL that a migration runs by hand on a database with links, on the default table names.

/**
 * Deletes the rows that name a purged link, and the variants of a deleted placement. Run it before
 * the foreign keys: a key refuses a table that holds such a row. Each table gives one notice with its count.
 */
export const LINK_ORPHANS_SQL = `DO $$
DECLARE
  child text;
  gone bigint;
BEGIN
  FOREACH child IN ARRAY ARRAY['partners_integration_links', 'partners_campaign_links', 'partners_domain_links', 'partners_bot_links', 'partners_landing_placements'] LOOP
    EXECUTE format('DELETE FROM %I c WHERE NOT EXISTS (SELECT 1 FROM partners_links l WHERE l.id = c.link_id)', child);
    GET DIAGNOSTICS gone = ROW_COUNT;
    RAISE NOTICE '%: deleted % rows of purged links', child, gone;
  END LOOP;
  DELETE FROM partners_landing_placement_variants v WHERE NOT EXISTS (SELECT 1 FROM partners_landing_placements p WHERE p.id = v.placement_id);
  GET DIAGNOSTICS gone = ROW_COUNT;
  RAISE NOTICE 'partners_landing_placement_variants: deleted % rows of purged links', gone;
END $$;`;

/** Sets the highest used link code of each partner from its links. Run it after the column \`last_link_code\` exists. */
export const LINK_CODES_SQL = `UPDATE partners_partners p SET last_link_code = l.code
FROM (SELECT partner_id, max(code) AS code FROM partners_links GROUP BY partner_id) l
WHERE l.partner_id = p.id AND l.code > p.last_link_code;`;
