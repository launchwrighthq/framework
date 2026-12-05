"""The Python half of tools/repo/function-length.mts.

Prints one JSON object per function or method of each file argument whose first to last line
count exceeds the limit: {"file", "line", "name", "length"}. A method name carries its class.
With --classes, it prints the classes over the limit instead (tools/repo/class-size.mts).
    python tools/repo/function_length.py [--classes] <limit> <file> ...
"""

import ast
import json
import sys


class Lengths(ast.NodeVisitor):
    def __init__(self, file: str, limit: int, classes: bool = False) -> None:
        self.file = file
        self.limit = limit
        self.classes = classes
        self.scope: list[str] = []
        self.found: list[dict[str, object]] = []

    def visit_ClassDef(self, node: ast.ClassDef) -> None:
        length = (node.end_lineno or node.lineno) - node.lineno + 1
        if self.classes and length > self.limit:
            self.found.append({"file": self.file, "line": node.lineno, "name": ".".join([*self.scope, node.name]), "length": length})
        self.scope.append(node.name)
        self.generic_visit(node)
        self.scope.pop()

    def visit_FunctionDef(self, node: ast.FunctionDef | ast.AsyncFunctionDef) -> None:
        length = (node.end_lineno or node.lineno) - node.lineno + 1
        name = ".".join([*self.scope, node.name])
        if not self.classes and length > self.limit:
            self.found.append({"file": self.file, "line": node.lineno, "name": name, "length": length})
        self.scope.append(node.name)
        self.generic_visit(node)
        self.scope.pop()

    visit_AsyncFunctionDef = visit_FunctionDef


def main(argv: list[str]) -> int:
    classes = argv[:1] == ["--classes"]
    if classes:
        argv = argv[1:]
    limit = int(argv[0])
    for file in argv[1:]:
        with open(file, encoding="utf-8") as handle:
            tree = ast.parse(handle.read(), filename=file)
        visitor = Lengths(file, limit, classes)
        visitor.visit(tree)
        for row in visitor.found:
            print(json.dumps(row))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
