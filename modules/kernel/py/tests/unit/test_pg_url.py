import pytest
from launchwright.kernel import libpq_url


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("postgresql+psycopg://u:p@h:5432/d", "postgresql://u:p@h:5432/d"),
        ("postgres+psycopg2://u@h/d", "postgresql://u@h/d"),
        ("postgresql://u@h/d?sslmode=require", "postgresql://u@h/d?sslmode=require"),
        ("postgres://u@h/d", "postgres://u@h/d"),
        ("host=h dbname=d", "host=h dbname=d"),
    ],
)
def test_libpq_url_drops_the_sqlalchemy_driver_part(url: str, expected: str) -> None:
    assert libpq_url(url) == expected
