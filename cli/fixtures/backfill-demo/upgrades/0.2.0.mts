import { sql } from 'drizzle-orm';

interface Ctx {
  db: { execute(q: unknown): Promise<{ rows: Array<{ n: number }> }> };
  module: string;
  version: string;
  out: (line: string) => void;
}

// One row per run, so a second run of a backfill shows in the count.
export default async function backfill(ctx: Ctx): Promise<void> {
  await ctx.db.execute(sql`create table if not exists demo_backfills (version text)`);
  await ctx.db.execute(sql`insert into demo_backfills values (${ctx.version})`);
  const { rows } = await ctx.db.execute(sql`select count(*)::int as n from demo_backfills`);
  ctx.out(`demo ${ctx.module} ${ctx.version} rows=${rows[0]?.n}`);
}
