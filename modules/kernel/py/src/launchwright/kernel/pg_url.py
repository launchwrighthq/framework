"""Postgres URLs for libpq, which refuses a SQLAlchemy ``postgresql+<driver>://`` scheme."""


def libpq_url(url: str) -> str:
    """The URL as libpq reads it: ``postgresql+psycopg://`` becomes ``postgresql://``."""
    scheme, sep, rest = url.partition("://")
    if sep and scheme.startswith(("postgresql+", "postgres+")):
        return "postgresql://" + rest
    return url
