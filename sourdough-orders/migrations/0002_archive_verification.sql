CREATE TABLE legacy_import_guard (
  matched INTEGER NOT NULL,
  expected INTEGER NOT NULL,
  CHECK (matched = expected)
);
