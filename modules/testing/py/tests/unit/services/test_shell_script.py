import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.testing.services.shell_script import script_commands


@pytest.mark.parametrize(
    ("script", "commands"),
    [
        ("if true; then git status; fi", ["git"]),
        ("set -e; curl x", ["curl"]),
        ("FOO=1 git log", ["git"]),
        ("cd /work && make all | grep error", ["make", "grep"]),
        ("echo $(curl x) done", ["curl"]),
        ("true # a comment\ngit status", ["git"]),
        ("for f in a b; do rm $f; done", ["rm"]),
        ("case $x in a|b) git x;; *) curl y;; esac; uv sync", ["git", "curl", "uv"]),
        ("git log 2>&1 >/dev/null", ["git"]),
        ("git commit -m 'a; curl b'", ["git"]),
        ("$TOOL run", ["$TOOL"]),
        ("`which git` status", ["`", "which"]),
    ],
)
def test_names_each_command_of_a_script(script: str, commands: list[str]) -> None:
    assert script_commands(script) == commands


def test_refuses_a_script_with_an_open_quote() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        script_commands("git commit -m 'open")
    assert caught.value.code == "testing.process"
    assert "git commit -m 'open" in caught.value.message
