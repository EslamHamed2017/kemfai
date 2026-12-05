#!/usr/bin/env python3
"""Reject direct Docker container removal that omits anonymous-volume cleanup.

Scope: tracked/new repository shell scripts. Logical lines using backslash continuation
are tokenized with shlex, including common shell command separators. Every literal
`docker rm` and `docker container rm` command must carry `-v` or `--volumes` before its
own command boundary. This is deliberately not a complete shell parser: aliases,
wrappers, eval/generated source, heredoc bodies, and variable-built Docker subcommands
are unsupported and must use lib_docker_test_cleanup.sh instead.
"""
from __future__ import annotations

import pathlib
import shlex
import subprocess
import sys


REPO = pathlib.Path(__file__).resolve().parent.parent
BOUNDARY_CHARS = frozenset(";&|()")


def shell_files() -> list[pathlib.Path]:
    if len(sys.argv) > 1:
        return [pathlib.Path(value).resolve() for value in sys.argv[1:]]
    tracked = subprocess.run(
        ["git", "ls-files", "*.sh"], cwd=REPO, check=True, text=True, capture_output=True
    ).stdout.splitlines()
    new = [path for path in REPO.rglob("*.sh") if ".git" not in path.parts]
    return sorted({*(REPO / value for value in tracked), *new})


def logical_lines(text: str):
    pending = ""
    start = 1
    for number, line in enumerate(text.splitlines(), 1):
        if not pending:
            start = number
        pending += line
        if pending.rstrip().endswith("\\"):
            pending = pending.rstrip()[:-1] + " "
            continue
        yield start, pending
        pending = ""
    if pending:
        yield start, pending


def is_boundary(token: str) -> bool:
    return bool(token) and all(character in BOUNDARY_CHARS for character in token)


def removal_commands(tokens: list[str]):
    for index, token in enumerate(tokens):
        if token != "docker":
            continue
        tail = tokens[index + 1 :]
        argument_start = 0
        if tail[:1] == ["rm"]:
            argument_start = index + 2
        elif tail[:2] == ["container", "rm"]:
            argument_start = index + 3
        else:
            continue
        arguments = []
        for argument in tokens[argument_start:]:
            if is_boundary(argument):
                break
            arguments.append(argument)
        yield arguments


def tokenize(line: str) -> list[str]:
    lexer = shlex.shlex(line, posix=True, punctuation_chars=";&|()")
    lexer.whitespace_split = True
    lexer.commenters = "#"
    return list(lexer)


failures: list[str] = []
for path in shell_files():
    try:
        content = path.read_text(encoding="utf-8")
    except (OSError, UnicodeError) as error:
        failures.append(f"{path}: unable to inspect: {error}")
        continue
    for line_number, line in logical_lines(content):
        if "docker" not in line or "rm" not in line:
            continue
        try:
            tokens = tokenize(line)
        except ValueError as error:
            failures.append(f"{path}:{line_number}: cannot parse Docker removal line: {error}")
            continue
        for arguments in removal_commands(tokens):
            if not any(
                arg == "--volumes"
                or (arg.startswith("-") and not arg.startswith("--") and "v" in arg[1:])
                for arg in arguments
            ):
                failures.append(
                    f"{path}:{line_number}: Docker container removal must include -v/--volumes"
                )

if failures:
    print("Docker test cleanup gate FAILED:", file=sys.stderr)
    print("\n".join(f"  {failure}" for failure in failures), file=sys.stderr)
    raise SystemExit(1)
print(f"Docker test cleanup gate passed ({len(shell_files())} shell scripts scanned under {REPO}).")
