// The URL fallback of config section `db` that `lw db` and `lw dev` share.

/** Section `db` with `url` from `DATABASE_URL` of the env file, when the section is `pg` and has no `url`. */
export function withEnvUrl(section: unknown, envValues: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(section as Record<string, unknown>) };
  if ((out.driver ?? 'pg') === 'pg' && out.url === undefined && envValues.DATABASE_URL) out.url = envValues.DATABASE_URL;
  return out;
}
