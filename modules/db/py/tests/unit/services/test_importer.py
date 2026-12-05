from typing import Any

import sqlalchemy as sa
from launchwright.db.services.importer import describe_metadata
from sqlalchemy.dialects import postgresql


def legacy_metadata() -> sa.MetaData:
    """A schema in the style of a product: checks, a partial index, a float, enums and arrays."""
    metadata = sa.MetaData()
    sa.Table(
        "customers",
        metadata,
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("name", sa.String(40), nullable=False, unique=True),
        sa.Column("score", sa.Float, nullable=False, server_default=sa.text("0")),
        sa.Column("state", sa.Enum("new", "active", name="customer_state"), nullable=False),
        sa.Column("tags", postgresql.ARRAY(sa.Text), server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("ratio", sa.Float, sa.CheckConstraint("ratio between 0 and 1")),
        sa.CheckConstraint("score >= 0", name="customers_score_positive"),
        sa.Index("customers_state_index", "name", postgresql_where=sa.text("state = 'active'")),
        sa.Index("customers_recent_index", sa.desc("created_at")),
    )
    sa.Table(
        "orders",
        metadata,
        sa.Column("id", sa.BigInteger, primary_key=True),
        sa.Column("customer_id", sa.Integer, sa.ForeignKey("customers.id", ondelete="CASCADE")),
        sa.Column("body", sa.Text, nullable=False),
        sa.Column("serial_no", sa.Integer, sa.Sequence("orders_serial_no_seq")),
        sa.Column("payload", postgresql.JSONB, index=True),
    )
    return metadata


def table(described: dict[str, Any], name: str) -> dict[str, Any]:
    found: dict[str, Any] = next(t for t in described["tables"] if t["name"] == name)
    return found


def test_describes_columns_with_types_defaults_and_keys() -> None:
    customers = table(describe_metadata(legacy_metadata()), "customers")
    assert customers["schema"] is None
    assert customers["columns"] == [
        {"name": "id", "type": "serial", "nullable": False, "default": None, "primary_key": True},
        {
            "name": "name",
            "type": "varchar(40)",
            "nullable": False,
            "default": None,
            "primary_key": False,
        },
        {
            "name": "score",
            "type": "double precision",
            "nullable": False,
            "default": "0",
            "primary_key": False,
        },
        {
            "name": "state",
            "type": "customer_state",
            "nullable": False,
            "default": None,
            "primary_key": False,
        },
        {
            "name": "tags",
            "type": "text[]",
            "nullable": True,
            "default": "'{}'",
            "primary_key": False,
        },
        {
            "name": "created_at",
            "type": "timestamp with time zone",
            "nullable": True,
            "default": "now()",
            "primary_key": False,
        },
        {
            "name": "ratio",
            "type": "double precision",
            "nullable": True,
            "default": None,
            "primary_key": False,
        },
    ]


def test_names_table_and_column_checks_as_postgres_does() -> None:
    customers = table(describe_metadata(legacy_metadata()), "customers")
    assert customers["checks"] == [
        {"name": "customers_ratio_check", "sql": "ratio between 0 and 1"},
        {"name": "customers_score_positive", "sql": "score >= 0"},
    ]


def test_describes_a_partial_index_and_a_unique_constraint() -> None:
    customers = table(describe_metadata(legacy_metadata()), "customers")
    assert customers["indexes"] == [
        {
            "name": "customers_name_key",
            "columns": ["name"],
            "unique": True,
            "where": None,
            "using": "btree",
            "constraint": True,
        },
        {
            "name": "customers_state_index",
            "columns": ["name"],
            "unique": False,
            "where": "state = 'active'",
            "using": "btree",
            "constraint": False,
        },
    ]


def test_describes_a_foreign_key_with_its_delete_action() -> None:
    orders = table(describe_metadata(legacy_metadata()), "orders")
    assert orders["foreign_keys"] == [
        {
            "name": "orders_customer_id_fkey",
            "columns": ["customer_id"],
            "ref_table": "customers",
            "ref_columns": ["id"],
            "on_delete": "cascade",
            "on_update": None,
        },
    ]
    assert [c["type"] for c in orders["columns"]] == [
        "bigserial",
        "integer",
        "text",
        "integer",
        "jsonb",
    ]


def test_lists_enums_and_objects_that_a_table_file_cannot_carry() -> None:
    described = describe_metadata(legacy_metadata())
    assert described["enums"] == [{"name": "customer_state", "values": ["new", "active"]}]
    assert described["unsupported"] == [
        {"kind": "enum", "name": "customer_state", "table": "customers"},
        {"kind": "index", "name": "customers_recent_index", "table": "customers"},
        {"kind": "sequence", "name": "orders_serial_no_seq", "table": "orders"},
    ]
    assert [t["name"] for t in described["tables"]] == ["customers", "orders"]


T, A, B = "t" * 40, "a" * 30, "b" * 30
"""A table and two columns whose generated constraint names pass 63 bytes."""
SHORT_CHECK = "t" * 28 + "_" + "b" * 28 + "_check"
SHORT_KEY = "t" * 29 + "_" + "a" * 29 + "_key"
SHORT_FKEY = "t" * 29 + "_" + "a" * 28 + "_fkey"


def long_name_metadata() -> sa.MetaData:
    metadata = sa.MetaData()
    sa.Table("parents", metadata, sa.Column("id", sa.Integer, primary_key=True))
    sa.Table(
        T,
        metadata,
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column(A, sa.Integer, sa.ForeignKey("parents.id")),
        sa.Column(B, sa.Integer, sa.CheckConstraint("b > 0")),
        sa.UniqueConstraint(A, B),
    )
    return metadata


def test_shortens_a_generated_name_to_63_bytes_as_postgres_does() -> None:
    long = table(describe_metadata(long_name_metadata()), T)
    names = (
        [c["name"] for c in long["checks"]],
        [i["name"] for i in long["indexes"]],
        [f["name"] for f in long["foreign_keys"]],
    )
    assert names == ([SHORT_CHECK], [SHORT_KEY], [SHORT_FKEY])


def test_reports_each_shortened_name_with_its_full_form() -> None:
    assert describe_metadata(long_name_metadata())["shortened"] == [
        {"kind": "check", "name": SHORT_CHECK, "full": f"{T}_{B}_check", "table": T},
        {"kind": "foreign_key", "name": SHORT_FKEY, "full": f"{T}_{A}_fkey", "table": T},
        {"kind": "unique", "name": SHORT_KEY, "full": f"{T}_{A}_{B}_key", "table": T},
    ]


def test_keeps_a_generated_name_of_63_bytes_whole() -> None:
    metadata = sa.MetaData()
    sa.Table("x" * 53, metadata, sa.Column("id", sa.Integer, sa.CheckConstraint("id > 0")))
    described = describe_metadata(metadata)
    assert (table(described, "x" * 53)["checks"][0]["name"], described["shortened"]) == (
        "x" * 53 + "_id_check",
        [],
    )


def test_clips_a_multibyte_name_on_a_character_boundary() -> None:
    metadata = sa.MetaData()
    name = "é" * 40
    sa.Table(name, metadata, sa.Column("id", sa.Integer, sa.CheckConstraint("id > 0")))
    check = table(describe_metadata(metadata), name)["checks"][0]["name"]
    assert check == "é" * 27 + "_id_check"


def seed_customers(target: sa.Table, connection: sa.Connection, **kw: object) -> None:
    """A Python listener: the importer cannot read what it does."""


def test_lists_the_triggers_functions_and_grants_of_the_ddl_listeners() -> None:
    metadata = sa.MetaData()
    customers = sa.Table("customers", metadata, sa.Column("id", sa.Integer, primary_key=True))
    function = sa.DDL(
        "CREATE OR REPLACE FUNCTION touch_updated() RETURNS trigger AS $$ BEGIN RETURN NEW; END $$"
        " LANGUAGE plpgsql"
    )
    sa.event.listen(metadata, "before_create", function)
    sa.event.listen(
        customers,
        "after_create",
        sa.DDL("CREATE TRIGGER customers_touch BEFORE UPDATE ON customers FOR EACH ROW"
               " EXECUTE FUNCTION touch_updated()"),
    )
    sa.event.listen(customers, "after_create", sa.DDL("GRANT SELECT, INSERT ON customers TO app"))
    sa.event.listen(
        customers, "after_create", sa.DDL("ALTER TABLE customers SET (fillfactor = 70)")
    )
    sa.event.listen(customers, "after_create", seed_customers)
    rows = describe_metadata(metadata)["unsupported"]
    assert rows == [
        {"kind": "trigger", "name": "customers_touch", "table": "customers"},
        {"kind": "grant", "name": "customers", "table": "customers"},
        {"kind": "ddl", "name": None, "table": "customers"},
        {"kind": "listener", "name": "seed_customers", "table": "customers"},
        {"kind": "function", "name": "touch_updated", "table": None},
    ]
