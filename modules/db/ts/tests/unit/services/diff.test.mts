import { basename } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSnapshot, writeDiff } from '../../../src/index.mts';
import { ARCHIVED_COLUMN, KIT_HISTORY, kitNotes, kitUsers } from '../../support/drizzle-kit.mts';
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
});
