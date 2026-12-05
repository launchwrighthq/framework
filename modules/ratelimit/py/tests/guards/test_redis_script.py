"""The Lua script of the Redis store is the script of the TS side, byte for byte."""

from pathlib import Path

from launchwright.ratelimit import TAKE_SCRIPT

TS_REDIS = Path(__file__).parents[3] / "ts" / "src" / "drivers" / "store" / "redis.mts"


def test_takes_the_same_lua_script_as_the_ts_side() -> None:
    ts = TS_REDIS.read_text()
    start = ts.index("export const TAKE_SCRIPT = `") + len("export const TAKE_SCRIPT = `")
    assert ts[start : ts.index("`;", start)] == TAKE_SCRIPT
