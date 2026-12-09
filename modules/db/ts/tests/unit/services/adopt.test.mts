import { createHash } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lastKitSnapshot, readKitHistory } from '../../../src/services/adopt.mts';
import { KIT_BASELINE, KIT_HISTORY, KIT_IDENTITY_HISTORY, KIT_TAGS, kitHistoryCopy } from '../../support/drizzle-kit.mts';

describe('readKitHistory', () => {
  it('gives each journal entry with the sha256 of its file text, and the baseline at the last entry', async () => {
    const history = await readKitHistory(KIT_HISTORY);
    expect(history.migrations.map((m) => m.tag)).toEqual(KIT_TAGS);
    const text = await readFile(join(KIT_HISTORY, `${KIT_TAGS[0]}.sql`), 'utf8');
    expect(history.migrations[0]?.hash).toBe(createHash('sha256').update(text).digest('hex'));
    expect(history.baseline.name).toBe(KIT_BASELINE);
  });

  it('refuses a folder without meta/_journal.json', async () => {
    const folder = await kitHistoryCopy();
    await rm(join(folder, 'meta', '_journal.json'));
    await expect(readKitHistory(folder)).rejects.toMatchObject({ code: 'db.adopt.history' });
  });

  it('refuses a journal entry whose SQL file is missing and names it', async () => {
    const folder = await kitHistoryCopy();
    await rm(join(folder, `${KIT_TAGS[1]}.sql`));
    await expect(readKitHistory(folder)).rejects.toMatchObject({ code: 'db.adopt.history', context: { migration: KIT_TAGS[1] } });
  });
});

describe('lastKitSnapshot', () => {
  it('reads the snapshot of the last entry with its check constraints', async () => {
    const snapshot = (await lastKitSnapshot(KIT_HISTORY)) as { tables: Record<string, { checkConstraints: object; indexes: object }> };
    expect(Object.keys(snapshot.tables).sort()).toEqual(['public.notes', 'public.users']);
    expect(snapshot.tables['public.notes']?.checkConstraints).toEqual({ notes_body_length: { name: 'notes_body_length', value: 'length("notes"."body") > 0' } });
    expect(Object.keys(snapshot.tables['public.notes']?.indexes ?? {})).toEqual(['notes_user_id_index']);
  });

  it('keeps the identity columns and the index conditions, and empties what the first diff never names', async () => {
    const snapshot = (await lastKitSnapshot(KIT_IDENTITY_HISTORY)) as {
      sequences: object;
      enums: object;
      tables: Record<string, { columns: Record<string, { identity?: { type: string } }>; indexes: Record<string, { where?: string }>; policies: object; isRLSEnabled: boolean }>;
    };
    const events = snapshot.tables['public.events'];
    expect([events?.columns.id?.identity?.type, events?.columns.position?.identity?.type]).toEqual(['always', 'byDefault']);
    expect(events?.indexes.events_kind_live?.where).toBe('"events"."deleted_at" is null');
    expect([snapshot.sequences, snapshot.enums, events?.policies, events?.isRLSEnabled]).toEqual([{}, {}, {}, false]);
  });

  it('refuses a snapshot of another drizzle-kit format version', async () => {
    const folder = await kitHistoryCopy();
    const file = join(folder, 'meta', '0002_snapshot.json');
    await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), version: '5' }));
    await expect(lastKitSnapshot(folder)).rejects.toMatchObject({ code: 'db.adopt.snapshot', context: { version: '5' } });
  });
});
