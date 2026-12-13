import { basename } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSnapshot, pendingDiff, type Snapshot, type SnapshotColumn, writeDiff } from '../../../src/index.mts';
import { ARCHIVED_COLUMN, KIT_DEFAULTS_HISTORY, KIT_HISTORY, KIT_IDENTITY_HISTORY, kitNotes, kitUsers } from '../../support/drizzle-kit.mts';
import { kitCounters } from '../../support/drizzle-kit-defaults.mts';
import { kitEvents } from '../../support/drizzle-kit-identity.mts';
import { migrationDir } from '../../support/migrations.mts';

describe('writeDiff', () => {
  it('starts from the last drizzle-kit snapshot when the folder has no diff state', async () => {
    const dir = await migrationDir({});
    const snapshot = buildSnapshot([kitUsers, kitNotes]);
    const first = await writeDiff({ dir, name: 'notes_archived', snapshot, adopt: { from: 'drizzle-kit', folder: KIT_HISTORY } });
    expect(first.statements).toEqual([ARCHIVED_COLUMN]);
    expect(basename(first.file ?? '')).toBe('0000_notes_archived.sql');
    const second = await writeDiff({ dir, name: 'again', snapshot, adopt: { from: 'drizzle-kit', folder: KIT_HISTORY } });
    expect(second).toEqual({ file: null, statements: [] });
  });

  it('writes nothing for the first diff of a history with a check, identity columns and a partial index that the tables match', async () => {
    const dir = await migrationDir({});
    const first = await writeDiff({ dir, name: 'first', snapshot: buildSnapshot([kitEvents]), adopt: { from: 'drizzle-kit', folder: KIT_IDENTITY_HISTORY } });
    expect(first).toEqual({ file: null, statements: [] });
  });

  it('writes the real change of a check, an identity and a partial index condition in the first diff', async () => {
    const snapshot = buildSnapshot([kitEvents]);
    const changed = {
      ...snapshot,
      tables: snapshot.tables.map((t) => ({
        ...t,
        columns: t.columns.map((c) => (c.name === 'position' ? { ...c, identity: undefined } : c)),
        checks: [{ name: 'events_amount_positive', expression: '"amount" > 1' }],
        indexes: t.indexes.map((i) => ({ ...i, where: '"deleted_at" is not null' })),
      })),
    };
    const statements = await pendingDiff({ dir: await migrationDir({}), snapshot: changed, adopt: { from: 'drizzle-kit', folder: KIT_IDENTITY_HISTORY } });
    expect([...statements].sort()).toEqual([
      'ALTER TABLE "events" ADD CONSTRAINT "events_amount_positive" CHECK ("amount" > 1);',
      'ALTER TABLE "events" ALTER COLUMN "position" DROP IDENTITY;',
      'ALTER TABLE "events" DROP CONSTRAINT "events_amount_positive";',
      'CREATE INDEX "events_kind_live" ON "events" USING btree ("kind") WHERE "deleted_at" is not null;',
      'DROP INDEX "events_kind_live";',
    ]);
  });

  it('writes nothing for the first diff of a history with number and boolean defaults and NULLS NOT DISTINCT that the tables match', async () => {
    const dir = await migrationDir({});
    const first = await writeDiff({ dir, name: 'first', snapshot: buildSnapshot([kitCounters]), adopt: { from: 'drizzle-kit', folder: KIT_DEFAULTS_HISTORY } });
    expect(first).toEqual({ file: null, statements: [] });
  });

  it('writes nothing for a quoted number or boolean literal that equals the history default', async () => {
    const snapshot = withCounters(buildSnapshot([kitCounters]), (c) => (c.name === 'tier' ? "'1'" : c.name === 'active' ? "'TRUE'" : c.default), true);
    const statements = await pendingDiff({ dir: await migrationDir({}), snapshot, adopt: { from: 'drizzle-kit', folder: KIT_DEFAULTS_HISTORY } });
    expect(statements).toEqual([]);
  });

  it('writes the real change of a default and of NULLS NOT DISTINCT in the first diff', async () => {
    const snapshot = withCounters(buildSnapshot([kitCounters]), (c) => (c.name === 'tier' ? '2' : c.name === 'active' ? 'false' : c.default), false);
    const statements = await pendingDiff({ dir: await migrationDir({}), snapshot, adopt: { from: 'drizzle-kit', folder: KIT_DEFAULTS_HISTORY } });
    expect([...statements].sort()).toEqual([
      'ALTER TABLE "counters" ADD CONSTRAINT "counters_owner" UNIQUE("owner_id","profile_id");',
      'ALTER TABLE "counters" ALTER COLUMN "active" SET DEFAULT false;',
      'ALTER TABLE "counters" ALTER COLUMN "tier" SET DEFAULT 2;',
      'ALTER TABLE "counters" DROP CONSTRAINT "counters_owner";',
    ]);
  });
});

/** `snapshot` with each column default from `defaultOf`, and with or without NULLS NOT DISTINCT on each unique. */
function withCounters(snapshot: Snapshot, defaultOf: (c: SnapshotColumn) => string | null, nullsNotDistinct: boolean): Snapshot {
  return {
    ...snapshot,
    tables: snapshot.tables.map((t) => ({
      ...t,
      columns: t.columns.map((c) => ({ ...c, default: defaultOf(c) })),
      uniques: t.uniques.map((u) => ({ name: u.name, columns: u.columns, ...(nullsNotDistinct ? { nullsNotDistinct: true as const } : {}) })),
    })),
  };
}
