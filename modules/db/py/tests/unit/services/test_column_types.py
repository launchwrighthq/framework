import pytest
from launchwright.db.services.column_types import column_type, type_spec
from launchwright.kernel import LaunchwrightError
from sqlalchemy.dialects import postgresql

ENUMS = {"mood": ["calm", "loud"]}


def ddl(sql_type: str) -> str:
    """The DDL type that the mapped SQLAlchemy type compiles to."""
    spec = type_spec(sql_type, ENUMS)
    assert spec is not None
    return str(spec.build().compile(dialect=postgresql.dialect()))


@pytest.mark.parametrize(
    ("sql_type", "expected"),
    [
        ("double precision", "DOUBLE PRECISION"),
        ("varchar(120)", "VARCHAR(120)"),
        ("text", "TEXT"),
        ("json", "JSON"),
        ("jsonb", "JSONB"),
        ("bigint", "BIGINT"),
        ("bytea", "BYTEA"),
        ("numeric(14, 6)", "NUMERIC(14, 6)"),
        ("timestamp (3) with time zone", "TIMESTAMP(3) WITH TIME ZONE"),
        ("mood", "mood"),
    ],
)
def test_maps_each_listed_sql_type_to_its_ddl(sql_type: str, expected: str) -> None:
    assert ddl(sql_type) == expected


@pytest.mark.parametrize(
    ("sql_type", "expected"),
    [
        ("text[]", "TEXT[]"),
        ("integer[][]", "INTEGER[][]"),
        ("varchar(20)[]", "VARCHAR(20)[]"),
        ("mood[]", "mood[]"),
    ],
)
def test_maps_an_array_with_its_item_type_and_dimensions(sql_type: str, expected: str) -> None:
    assert ddl(sql_type) == expected


def test_maps_an_enum_with_its_values_and_no_create_type() -> None:
    spec = type_spec("mood", ENUMS)
    assert spec is not None
    built = spec.build()
    assert isinstance(built, postgresql.ENUM)
    assert built.enums == ENUMS["mood"]
    assert built.create_type is False


def test_gives_no_mapping_for_an_unknown_type_or_item_type() -> None:
    assert type_spec("vector(3)") is None
    assert type_spec("vector(3)[]") is None
    assert type_spec("mood") is None


def test_column_type_names_the_table_column_and_type_of_an_unknown_type() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        column_type("embeddings", "vec", "vector(3)")
    assert caught.value.code == "db.type.unknown"
    assert caught.value.context == {"table": "embeddings", "column": "vec", "type": "vector(3)"}
    assert "embeddings" in caught.value.message
    assert "vec" in caught.value.message
    assert "vector(3)" in caught.value.message
