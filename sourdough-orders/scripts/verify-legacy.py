#!/usr/bin/env python3
"""Check the JSON output of wrangler d1 execute --file verify.sql --json."""
import json
import sys
from pathlib import Path

manifest = json.loads(Path(sys.argv[1]).read_text(encoding="utf8"))
reports = json.loads(Path(sys.argv[2]).read_text(encoding="utf8"))
counts = [row for statement in reports if statement.get("success") for row in statement["results"]]
if (
    not counts
    or len(counts) != len(reports)
    or counts[-1]["expected"] != manifest["count"]
    or sum(row["expected"] for row in counts[:-1]) != manifest["count"]
    or any(row["matched"] != row["expected"] for row in counts)
):
    raise SystemExit("Archive verification failed. Do not cut over.")
print(f"Verified {manifest['count']} archived orders against the export.")
