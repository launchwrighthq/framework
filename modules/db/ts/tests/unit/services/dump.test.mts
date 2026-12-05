import { describe, expect, it } from 'vitest';
import { DIFF_LINES, dumpDiff, dumpFingerprint, normalizeDump } from '../../../src/index.mts';

const DUMP = `--
-- PostgreSQL database dump
--

\\restrict abc123

SET statement_timeout = 0;
SELECT pg_catalog.set_config('search_path', '', false);

CREATE FUNCTION public.touch() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.at := now();
  RETURN NEW;
END;
$$;

CREATE TABLE public.items (
    id integer NOT NULL,
    price integer NOT NULL,
    CONSTRAINT items_price_positive CHECK ((price > 0))
);

ALTER TABLE ONLY public.items
    ADD CONSTRAINT items_pkey PRIMARY KEY (id);
`;

/** The same schema with the columns, the statements and the session lines in another order. */
const REORDERED = `\\restrict other

ALTER TABLE ONLY public.items
    ADD CONSTRAINT items_pkey PRIMARY KEY (id);

CREATE TABLE public.items (
    CONSTRAINT items_price_positive CHECK ((price > 0)),
    price integer NOT NULL,
    id integer NOT NULL
);

SET lock_timeout = 0;

CREATE FUNCTION public.touch() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.at := now();
  RETURN NEW;
END;
$$;
`;

describe('normalizeDump', () => {
  it('gives one form for two dumps that differ only in order and session lines', () => {
    expect(normalizeDump(REORDERED)).toEqual(normalizeDump(DUMP));
    expect(dumpFingerprint(normalizeDump(REORDERED))).toBe(dumpFingerprint(normalizeDump(DUMP)));
  });

  it('keeps a function body with semicolons as one item', () => {
    const body = normalizeDump(DUMP).find((s) => s.startsWith('CREATE FUNCTION'));
    expect(body?.split('\n')).toEqual(['CREATE FUNCTION public.touch() RETURNS trigger', 'LANGUAGE plpgsql', 'AS $$', 'BEGIN', 'NEW.at := now();', 'RETURN NEW;', 'END;', '$$;']);
  });
});

/** A dump of pg_dump 17: id and created_at first, and a pg_attver counter on each column. */
const ATTVER = `CREATE TABLE public.orders (
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    total numeric(12,2) NOT NULL
);

ALTER TABLE ONLY public.orders ALTER COLUMN id SET (pg_attver=41);
ALTER TABLE ONLY public.orders ALTER COLUMN created_at SET (pg_attver=42);
ALTER TABLE ONLY public.orders ALTER COLUMN total SET (n_distinct=-1, pg_attver=43);
`;

/** The same schema built in another database: id and created_at last, other pg_attver counters. */
const ATTVER_OTHER = `CREATE TABLE public.orders (
    total numeric(12,2) NOT NULL,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.orders ALTER COLUMN total SET (pg_attver=7, n_distinct=-1);
ALTER TABLE ONLY public.orders ALTER COLUMN id SET (pg_attver=5);
ALTER TABLE ONLY public.orders ALTER COLUMN created_at SET (pg_attver=6);
`;

describe('normalizeDump with pg_attver', () => {
  it('drops a column option statement that holds only pg_attver', () => {
    expect(normalizeDump(ATTVER).filter((s) => s.includes('ALTER COLUMN'))).toEqual(['ALTER TABLE ONLY public.orders ALTER COLUMN total SET (n_distinct=-1);']);
  });

  it('gives one form for two databases that differ in pg_attver counters and column order', () => {
    expect(dumpDiff(normalizeDump(ATTVER), normalizeDump(ATTVER_OTHER))).toEqual({ lines: [], total: 0 });
  });

  it('keeps a column option that differs beside pg_attver', () => {
    const other = ATTVER_OTHER.replace('n_distinct=-1', 'n_distinct=-0.5');
    expect(dumpDiff(normalizeDump(ATTVER), normalizeDump(other))).toEqual({
      lines: ['- ALTER TABLE ONLY public.orders ALTER COLUMN total SET (n_distinct=-1);', '+ ALTER TABLE ONLY public.orders ALTER COLUMN total SET (n_distinct=-0.5);'],
      total: 2,
    });
  });

  it('still names a changed column type in reordered columns', () => {
    const other = ATTVER_OTHER.replace('total numeric(12,2) NOT NULL', 'total integer NOT NULL');
    expect(dumpDiff(normalizeDump(ATTVER), normalizeDump(other))).toEqual({
      lines: ['- CREATE TABLE public.orders: total numeric(12,2) NOT NULL', '+ CREATE TABLE public.orders: total integer NOT NULL'],
      total: 2,
    });
  });
});

describe('dumpDiff', () => {
  it('names the one changed column of a table', () => {
    const changed = DUMP.replace('price integer NOT NULL', 'price bigint NOT NULL');
    expect(dumpDiff(normalizeDump(DUMP), normalizeDump(changed))).toEqual({
      lines: ['- CREATE TABLE public.items: price integer NOT NULL', '+ CREATE TABLE public.items: price bigint NOT NULL'],
      total: 2,
    });
  });

  it('gives the first 50 lines and counts every line', () => {
    const a = Array.from({ length: 60 }, (_v, i) => `CREATE SEQUENCE public.s${String(i).padStart(2, '0')};`).join('\n');
    const diff = dumpDiff(normalizeDump(a), []);
    expect(diff.total).toBe(60);
    expect(diff.lines).toHaveLength(DIFF_LINES);
    expect(diff.lines[0]).toBe('- CREATE SEQUENCE public.s00;');
  });
});
