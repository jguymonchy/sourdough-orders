CREATE TABLE flavors (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price BETWEEN 1 AND 100000),
  photo TEXT NOT NULL DEFAULT ''
);

CREATE TABLE markets (
  date TEXT PRIMARY KEY,
  location TEXT NOT NULL,
  hours TEXT NOT NULL,
  open INTEGER NOT NULL DEFAULT 0 CHECK (open IN (0,1)),
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0,1))
);

CREATE TABLE menu (
  market TEXT NOT NULL REFERENCES markets(date),
  flavor INTEGER NOT NULL REFERENCES flavors(id),
  capacity INTEGER NOT NULL CHECK (capacity BETWEEN 0 AND 10000),
  sold INTEGER NOT NULL DEFAULT 0 CHECK (sold BETWEEN 0 AND capacity),
  PRIMARY KEY (market, flavor)
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  market TEXT NOT NULL REFERENCES markets(date),
  location TEXT NOT NULL,
  hours TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  notes TEXT NOT NULL,
  created TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  paid INTEGER NOT NULL DEFAULT 0 CHECK (paid IN (0,1)),
  picked INTEGER NOT NULL DEFAULT 0 CHECK (picked IN (0,1))
);
CREATE INDEX orders_market ON orders(market, created);

CREATE TABLE lines (
  order_id TEXT NOT NULL REFERENCES orders(id),
  flavor INTEGER NOT NULL REFERENCES flavors(id),
  name TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price BETWEEN 1 AND 100000),
  qty INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 99),
  PRIMARY KEY (order_id, flavor)
);

CREATE TRIGGER reserve_inventory BEFORE INSERT ON lines
BEGIN
  UPDATE menu SET sold = sold + NEW.qty
  WHERE market = (SELECT market FROM orders WHERE id = NEW.order_id)
    AND flavor = NEW.flavor AND sold + NEW.qty <= capacity;
  SELECT CASE WHEN changes() != 1 THEN RAISE(ABORT, 'inventory_unavailable') END;
END;

CREATE TABLE email_outbox (
  order_id TEXT NOT NULL REFERENCES orders(id),
  audience TEXT NOT NULL CHECK (audience IN ('customer', 'bakery')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (order_id, audience)
);
CREATE INDEX email_ready ON email_outbox(sent, next_attempt);

CREATE TABLE legacy_orders (
  id TEXT PRIMARY KEY,
  created TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload))
);
