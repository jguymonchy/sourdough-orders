#!/usr/bin/env python3
"""Prepare a private, restartable D1 archive import and content verification."""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path


def literal(value):
    # SQLite hex literals safely carry UTF-8, including quotes and newlines.
    return "CAST(X'" + value.encode("utf8").hex() + "' AS TEXT)"


def guarded(check):
    return "INSERT INTO legacy_import_guard(matched,expected) " + check


def write_batch(imports, checks, values):
    insert, check = make_statements(values)
    imports.write(insert)
    imports.write(guarded(check))
    checks.write(check)


def make_statements(values):
    tuples = ",\n".join(values)
    insert = (
        "INSERT INTO legacy_orders(id,created,payload) VALUES\n" + tuples
        + "\nON CONFLICT(id) DO UPDATE SET created=excluded.created,payload=excluded.payload;\n"
    )
    check = (
        "WITH expected(id,created,payload) AS (VALUES\n" + tuples
        + ") SELECT count(*) AS matched, " + str(len(values)) + " AS expected"
        + " FROM expected JOIN legacy_orders AS actual USING(id)"
        + " WHERE actual.created=expected.created AND actual.payload=expected.payload;\n"
    )
    return insert, check


def prepare(source, destination):
    ids = set()
    source_hash = hashlib.sha256()
    os.umask(0o077)
    destination.mkdir(mode=0o700)
    with (
        source.open("rb") as export,
        (destination / "import.sql").open("x", encoding="utf8") as imports,
        (destination / "verify.sql").open("x", encoding="utf8") as checks,
    ):
        values = []
        size = 0
        for index, line in enumerate(export, 1):
            source_hash.update(line)
            try:
                record = json.loads(line)
                key = record["id"]
                if not isinstance(key, str) or not key or key in ids:
                    raise ValueError("Missing or duplicate ID")
                timestamp = ""
                if record.get("created_at") is not None:
                    created = datetime.datetime.fromisoformat(record["created_at"])
                    if created.utcoffset() is None:
                        raise ValueError("Missing timestamp offset")
                    timestamp = created.astimezone(datetime.timezone.utc).isoformat(timespec="microseconds")
            except (TypeError, KeyError, ValueError) as error:
                raise SystemExit(f"Invalid export record at line {index}. Discard the incomplete output.") from error
            ids.add(key)
            payload = line.decode("utf-8").strip()
            entry = "(" + ",".join(map(literal, (key, timestamp, payload))) + ")"
            if len(entry) > 70000:
                raise SystemExit(f"Export row {index} exceeds the tool's safe statement size.")
            if values and size + len(entry) > 70000:
                write_batch(imports, checks, values)
                values = []
                size = 0
            values.append(entry)
            size += len(entry) + 2
        if values:
            write_batch(imports, checks, values)
        final_check = f"SELECT count(*) AS matched, {len(ids)} AS expected FROM legacy_orders;\n"
        imports.write(guarded(final_check))
        imports.write("DELETE FROM legacy_import_guard;\n")
        checks.write(final_check)
    manifest = {"count": len(ids), "source_sha256": source_hash.hexdigest()}
    (destination / "manifest.json").write_text(json.dumps(manifest) + "\n", encoding="utf8")
    print(f"Prepared {len(ids)} legacy orders. Keep all generated files private.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path, help="new directory outside the checkout")
    arguments = parser.parse_args()
    prepare(arguments.source, arguments.destination)
