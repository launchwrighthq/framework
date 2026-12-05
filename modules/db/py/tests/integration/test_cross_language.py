"""TS writes rows to the test Postgres through Drizzle; Python reads them through load_tables."""

import json
import subprocess
import uuid
from datetime import UTC, datetime
from pathlib import Path

import sqlalchemy as sa
from launchwright.db import create_engine, generate_tables_py, load_tables, session

ROOT = Path(__file__).parents[5]
WRITER = ROOT / "modules" / "db" / "ts" / "tests" / "support" / "cross-writer.mts"
TENANT = "0190f0f0-0000-7000-8000-00000000000a"


async def test_python_reads_rows_that_ts_wrote(db_url: str, tmp_path: Path) -> None:
    suffix = uuid.uuid4().hex[:12]
    run = subprocess.run(
        ["node", "--import", "tsx", str(WRITER), db_url, str(tmp_path), suffix],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert run.returncode == 0, run.stderr
    written = json.loads(run.stdout.strip().splitlines()[-1])

    tables = load_tables(tmp_path / "snapshot.json")
    users, articles = tables["auth_users"], tables["app_articles"]
    assert users.name == f"lwdb_users_{suffix}"
    assert articles.name == f"lwdb_articles_{suffix}"

    engine = create_engine(db_url)
    try:
        async with session(engine) as s:
            user = (await s.execute(sa.select(users))).mappings().one()
            article = (await s.execute(sa.select(articles))).mappings().one()
            joined = (
                await s.execute(
                    sa.select(users.c.display_name, articles.c.name).join_from(
                        articles, users, articles.c.owner_id == users.c.id
                    )
                )
            ).one()

        assert user["id"] == written["user"]["id"]
        assert user["tenant_id"] == TENANT
        assert user["display_name"] == "Ann"
        assert user["email"] == "ann@example.test"
        assert user["locale"] == "en"
        assert user["credits"] == 7
        assert user["pro_until"] == datetime(2030, 1, 2, 3, 4, 5, tzinfo=UTC)
        assert article["id"] == written["article"]["id"]
        assert article["price"] == 1999
        assert article["currency"] == "EUR"
        assert article["published_at"] is None
        assert tuple(joined) == ("Ann", "Intro")

        generated = generate_tables_py(tmp_path / "snapshot.json", tmp_path / "tables.py")
        assert f"'lwdb_users_{suffix}'" in generated.read_text()
    finally:
        async with engine.begin() as conn:
            await conn.execute(sa.text(f'DROP TABLE IF EXISTS "{articles.name}", "{users.name}"'))
        await engine.dispose()
