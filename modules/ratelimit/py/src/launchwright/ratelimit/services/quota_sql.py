"""The SQL of the quota store, the same statements as ``services/quota-sql.mts`` in TS.

The lines of a reserve arrive as one jsonb array, so each statement has a fixed text. The local
day of a line is ``(:at AT TIME ZONE tz)::date``, and its window ends at the next local midnight.
"""

from __future__ import annotations

from launchwright.ratelimit.services.quota_plan import QuotaTables

AT = "CAST(:at AS timestamptz)"
LINES = (
    "jsonb_to_recordset(CAST(:lines AS jsonb)) AS v(policy text, subject text, tz text, "
    "cost int, lim int, hold int)"
)
DAY = f"CAST(({AT} AT TIME ZONE v.tz) AS date)"
SAME_DAY = "w.policy = {a}.policy AND w.subject = {a}.subject AND w.day = {a}.day"


def ensure_windows_sql(t: QuotaTables) -> str:
    """Inserts the window of each line for its local day, when it is missing.

    The rows go in key order, as in ``reserve_sql``, so two reserves on the same new windows
    cannot deadlock on the primary key.
    """
    return (
        f"INSERT INTO {t.windows} (policy, subject, day, ends_at, used, held, updated_at) "
        f"SELECT v.policy, v.subject, {DAY}, CAST({DAY} + 1 AS timestamp) AT TIME ZONE v.tz, "
        f"0, 0, {AT} FROM {LINES} ORDER BY 1, 2, 3 ON CONFLICT DO NOTHING"
    )


def reserve_sql(t: QuotaTables) -> str:
    """Holds every line in one statement, or none. One output row per window, with the counts
    before the hold.

    ``locked`` takes the row lock of each window in key order, so it reads the newest ``used``
    and ``held``. ``fits`` is the room of one window, ``ok`` the room of all, ``added`` the holds.
    """
    return (
        f"WITH want AS (SELECT v.policy, v.subject, {DAY} AS day, v.cost, v.lim, v.hold "
        f"FROM {LINES}), "
        "locked AS (SELECT w.policy, w.subject, w.day, w.used, w.held, w.ends_at, want.cost, "
        f"want.lim, want.hold FROM {t.windows} w JOIN want ON {SAME_DAY.format(a='want')} "
        "ORDER BY w.policy, w.subject, w.day FOR UPDATE OF w), "
        "verdict AS (SELECT count(*) = :n AND coalesce(bool_and(used + held + cost <= lim), false) "
        "AS ok FROM locked), "
        f"moved AS (UPDATE {t.windows} w SET held = w.held + l.cost, updated_at = {AT} "
        f"FROM locked l, verdict v WHERE v.ok AND {SAME_DAY.format(a='l')} "
        "RETURNING w.policy, w.subject, w.day, l.cost, l.hold), "
        f"added AS (INSERT INTO {t.reservations} "
        "(id, policy, subject, day, cost, owner, state, created_at, expires_at) "
        "SELECT CAST(:id AS uuid), m.policy, m.subject, m.day, m.cost, :owner, 'held', "
        f"{AT}, {AT} + make_interval(secs => m.hold) FROM moved m RETURNING id) "
        "SELECT l.policy, l.ends_at, l.used + l.held + l.cost <= l.lim AS fits, v.ok, "
        "CAST((SELECT count(*) FROM added) AS int) AS added, l.subject, "
        "CAST(l.day AS text) AS day, l.used, l.held, l.cost, l.lim "
        "FROM locked l CROSS JOIN verdict v"
    )


def settle_sql(t: QuotaTables, *, commit: bool) -> str:
    """Commit: ``held``, ``released`` or ``expired`` rows become ``committed`` and count as used.

    Release: ``held`` rows become ``released``. Returns ``moved``, the number of rows moved.
    """
    states = "'held', 'released', 'expired'" if commit else "'held'"
    used = ", used = w.used + s.cost" if commit else ""
    return (
        "WITH old AS (SELECT r.policy, r.subject, r.day, r.cost, r.state "
        f"FROM {t.reservations} r WHERE r.id = CAST(:id AS uuid) AND r.state IN ({states}) "
        "FOR UPDATE), "
        f"moved AS (UPDATE {t.reservations} r SET state = :to, settled_at = {AT} FROM old "
        "WHERE r.id = CAST(:id AS uuid) AND r.policy = old.policy AND r.subject = old.subject "
        "AND r.day = old.day RETURNING old.policy, old.subject, old.day, old.cost, old.state), "
        "sums AS (SELECT policy, subject, day, "
        "CAST(sum(CASE WHEN state = 'held' THEN cost ELSE 0 END) AS int) AS held, "
        "CAST(sum(cost) AS int) AS cost FROM moved GROUP BY policy, subject, day), "
        f"windows AS (UPDATE {t.windows} w SET held = greatest(w.held - s.held, 0){used}, "
        f"updated_at = {AT} FROM sums s WHERE {SAME_DAY.format(a='s')} RETURNING 1) "
        "SELECT CAST((SELECT count(*) FROM moved) AS int) AS moved, "
        "CAST((SELECT count(*) FROM windows) AS int) AS windows"
    )


def refund_sql(t: QuotaTables) -> str:
    """Lowers the cost of a committed reservation and ``used`` of each of its windows by ``:cost``,
    or by all that is left for NULL.

    The row lock of ``old`` makes a second refund wait and read the cost that the first one left,
    so the sum of the refunds is never above the committed cost.
    """
    return (
        "WITH old AS (SELECT r.policy, r.subject, r.day, "
        "least(r.cost, coalesce(CAST(:cost AS int), r.cost)) AS back "
        f"FROM {t.reservations} r WHERE r.id = CAST(:id AS uuid) AND r.state = 'committed' "
        "AND r.cost > 0 FOR UPDATE), "
        "locked AS (SELECT w.policy, w.subject, w.day, old.back "
        f"FROM {t.windows} w JOIN old ON {SAME_DAY.format(a='old')} "
        "ORDER BY w.policy, w.subject, w.day FOR UPDATE OF w), "
        f"moved AS (UPDATE {t.reservations} r SET cost = r.cost - old.back FROM old "
        "WHERE r.id = CAST(:id AS uuid) AND r.policy = old.policy AND r.subject = old.subject "
        "AND r.day = old.day RETURNING old.back), "
        f"windows AS (UPDATE {t.windows} w SET used = greatest(w.used - l.back, 0), "
        f"updated_at = {AT} FROM locked l WHERE {SAME_DAY.format(a='l')} RETURNING 1) "
        "SELECT CAST(count(*) AS int) AS moved, CAST(coalesce(max(back), 0) AS int) AS cost, "
        "CAST((SELECT count(*) FROM windows) AS int) AS windows FROM moved"
    )


def states_sql(t: QuotaTables) -> str:
    """The states of the rows of a reservation."""
    return f"SELECT DISTINCT state FROM {t.reservations} WHERE id = CAST(:id AS uuid)"


TABLE_EXISTS = "SELECT to_regclass(CAST(:name AS text)) IS NOT NULL AS present"
"""One row with ``present`` true when the table ``:name`` exists on the search path."""


def expire_sql(t: QuotaTables, *, effects: bool) -> str:
    """Settles at most ``:batch`` holds whose ``expires_at`` has passed. Returns ``n``.

    With ``effects`` (``t.effects`` exists), a hold whose owner effect is ``submitted`` or
    ``uncertain`` stays, and a hold whose owner effect is ``confirmed`` is committed. Any other
    hold expires.
    """
    owner = f"SELECT 1 FROM {t.effects} e WHERE CAST(e.id AS text) = r.owner AND e.state"
    owned = f" AND NOT EXISTS ({owner} IN ('submitted', 'uncertain'))" if effects else ""
    confirmed = f"EXISTS ({owner} = 'confirmed')" if effects else "false"
    return (
        "WITH due AS MATERIALIZED ("
        f"SELECT r.id, r.policy, r.subject, r.day, {confirmed} AS confirmed "
        f"FROM {t.reservations} r WHERE r.state = 'held' AND r.expires_at <= {AT}{owned} "
        "ORDER BY r.expires_at LIMIT :batch FOR UPDATE OF r SKIP LOCKED), "
        f"moved AS (UPDATE {t.reservations} r SET state = CASE WHEN due.confirmed "
        f"THEN 'committed' ELSE 'expired' END, settled_at = {AT} FROM due "
        "WHERE r.id = due.id AND r.policy = due.policy AND r.subject = due.subject "
        "AND r.day = due.day RETURNING r.policy, r.subject, r.day, r.cost, due.confirmed), "
        "sums AS (SELECT policy, subject, day, CAST(sum(cost) AS int) AS cost, "
        "CAST(sum(CASE WHEN confirmed THEN cost ELSE 0 END) AS int) AS used "
        "FROM moved GROUP BY policy, subject, day), "
        f"windows AS (UPDATE {t.windows} w SET held = greatest(w.held - s.cost, 0), "
        f"used = w.used + s.used, updated_at = {AT} FROM sums s "
        f"WHERE {SAME_DAY.format(a='s')} RETURNING 1) "
        "SELECT CAST((SELECT count(*) FROM moved) AS int) AS n"
    )


def prune_sql(t: QuotaTables) -> str:
    """Deletes at most ``:batch`` settled holds and ``:batch`` windows that ended before
    ``:before``. A window with an open hold stays. Returns ``n``, the deleted rows."""
    before = "CAST(:before AS timestamptz)"
    return (
        f"WITH gone AS (DELETE FROM {t.reservations} WHERE ctid IN (SELECT ctid "
        f"FROM {t.reservations} WHERE state <> 'held' AND expires_at < {before} "
        "LIMIT :batch) RETURNING 1), "
        f"ended AS (DELETE FROM {t.windows} w WHERE ctid IN (SELECT ctid FROM {t.windows} x "
        f"WHERE x.ends_at < {before} AND NOT EXISTS (SELECT 1 FROM {t.reservations} r "
        "WHERE r.policy = x.policy AND r.subject = x.subject AND r.day = x.day "
        "AND r.state = 'held') LIMIT :batch) RETURNING 1) "
        "SELECT CAST((SELECT count(*) FROM gone) AS int) "
        "+ CAST((SELECT count(*) FROM ended) AS int) AS n"
    )


def usage_sql(t: QuotaTables) -> str:
    """One row: the window of ``:policy`` and ``:subject`` for the local day of ``:at`` in
    ``:tz``, with 0 used and held when it has no row."""
    tz = "CAST(:tz AS text)"
    return (
        "SELECT CAST(d.day AS text) AS day, coalesce(w.used, 0) AS used, "
        f"coalesce(w.held, 0) AS held, CAST(d.day + 1 AS timestamp) AT TIME ZONE {tz} AS ends_at "
        f"FROM (SELECT CAST(({AT} AT TIME ZONE {tz}) AS date) AS day) d "
        f"LEFT JOIN {t.windows} w ON w.policy = :policy AND w.subject = :subject "
        "AND w.day = d.day"
    )


def create_quota_tables_sql(t: QuotaTables) -> list[str]:
    """The DDL of ``schema.mts`` for both tables, for tests and a project without migrations."""
    return [
        f"CREATE TABLE IF NOT EXISTS {t.windows} (policy text NOT NULL, subject text NOT NULL, "
        "day date NOT NULL, ends_at timestamptz NOT NULL, used integer NOT NULL DEFAULT 0, "
        "held integer NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now(), "
        "PRIMARY KEY (policy, subject, day))",
        f"CREATE TABLE IF NOT EXISTS {t.reservations} (id uuid NOT NULL, policy text NOT NULL, "
        "subject text NOT NULL, day date NOT NULL, cost integer NOT NULL, owner text NOT NULL, "
        "state text NOT NULL DEFAULT 'held', created_at timestamptz NOT NULL DEFAULT now(), "
        "expires_at timestamptz NOT NULL, settled_at timestamptz, "
        "PRIMARY KEY (id, policy, subject, day))",
    ]
