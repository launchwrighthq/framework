"""A SQLAlchemy ``MetaData`` for the import and adopt test of ``lw db import``.

It holds a check constraint, a partial index, a float column, a unique constraint, a foreign key
with ON DELETE and ON UPDATE, an array column and an enum column. ``python -m import_fixture``
prints the DDL that ``metadata.create_all`` runs on Postgres.
"""

from __future__ import annotations

from typing import Any

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

metadata = sa.MetaData()

orgs = sa.Table(
    "orgs",
    metadata,
    sa.Column("id", sa.Uuid, primary_key=True, server_default=sa.text("gen_random_uuid()")),
    sa.Column("name", sa.String(120), nullable=False),
    sa.Column("slug", sa.Text, nullable=False),
    sa.UniqueConstraint("slug", name="orgs_slug_key"),
)

products = sa.Table(
    "products",
    metadata,
    sa.Column("id", sa.Integer, primary_key=True, autoincrement=False),
    sa.Column(
        "org_id",
        sa.Uuid,
        sa.ForeignKey(
            "orgs.id", name="products_org_id_fkey", ondelete="CASCADE", onupdate="CASCADE"
        ),
        nullable=False,
    ),
    sa.Column("price", sa.Float, nullable=False),
    sa.Column("status", postgresql.ENUM("draft", "live", name="product_status"), nullable=False),
    sa.Column("tags", postgresql.ARRAY(sa.Text)),
    sa.Column("deleted_at", sa.DateTime(timezone=True)),
    sa.CheckConstraint("price > 0", name="products_price_positive"),
    sa.Index("ix_products_org_live", "org_id", postgresql_where=sa.text("deleted_at IS NULL")),
)


def ddl() -> str:
    """The statements of ``metadata.create_all`` on Postgres, each one ending in ``;``."""
    statements: list[str] = []

    def collect(clause: Any, *_multiparams: Any, **_params: Any) -> None:
        statements.append(f"{str(clause.compile(dialect=engine.dialect)).strip()};")

    engine = sa.create_mock_engine(sa.make_url("postgresql+psycopg://"), collect)
    metadata.create_all(engine, checkfirst=False)
    return "\n".join(statements)


if __name__ == "__main__":
    print(ddl())
