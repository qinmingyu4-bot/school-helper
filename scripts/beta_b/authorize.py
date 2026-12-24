"""Produce the minimal B-only remote gate program for a verified GitHub push."""

import json
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from request import REQUEST
from gate import SHA, check, contract


def program(commit, req):
    check(re.fullmatch(SHA, commit), "Invalid GitHub SHA")
    return Path(__file__).with_name("gate.py").read_text() + f"\naction({contract(req)!r}, {commit!r})\n"


if __name__ == "__main__":
    print(program(sys.argv[1], json.loads(REQUEST.read_text())))
