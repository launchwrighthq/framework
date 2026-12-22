import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.testing.services.shell_script import script_commands
from launchwright.testing.services.sweep import sweep

CASES: list[tuple[str, list[str]]] = [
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
    ("trap - EXIT; kill -0 1; ulimit -n 64; git log", ["git"]),
    ("trap 'rm -f x; curl y' EXIT", ["rm", "curl"]),
    ("while :; do break; done; type git; hash git; getopts a o", []),
    ("exec git status", ["git"]),
    ("2>/dev/null git log ''; git diff '' a", ["git", "git"]),
    ("exec 3>&1; command -v curl; command -p git log", ["git"]),
    ("command -x curl", ["-x"]),
    ("die() { echo no; exit 1; }; git log || die", ["git"]),
    ("clean () {\n  rm x\n}\ntrap clean EXIT\nclean", ["rm"]),
    ("function up { make; }; up", ["make"]),
    ("function up() { make; }; up", ["make"]),
    ("git() { command git -q; }; git log", ["git"]),
    ("run() { $TOOL; }; run", ["$TOOL"]),
    ("cat <<EOF\ncurl x\nit's text\nEOF\ngit log", ["cat", "git"]),
    ("cat <<-'E F' | grep x\n\tcurl x\n\tE F\ngit log", ["cat", "grep", "git"]),
    ("cat <<A <<\\B\ncurl\nA\nmake\nB\ngit log", ["cat", "git"]),
    ("cat <<EOF\ncurl x\ngit log", ["cat", "curl", "git"]),
    ("echo '<<EOF'\ncurl x\nEOF", ["curl", "EOF"]),
    ("cat <<<EOF\ncurl x\nEOF", ["cat", "curl", "EOF"]),
    ("true # <<EOF\ncurl x\nEOF", ["curl", "EOF"]),
]


def test_names_each_command_of_a_script() -> None:
    def check(case: tuple[str, list[str]]) -> None:
        script, commands = case
        assert script_commands(script) == commands

    sweep(CASES, check)


def test_refuses_a_script_with_an_open_quote() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        script_commands("git commit -m 'open")
    assert caught.value.code == "testing.process"
    assert "git commit -m 'open" in caught.value.message
