-- ---------------------------------------------------------------------------
-- 001_init.sql — Ticket Booking schema (PostgreSQL 13+)
-- Money: integer cents (USD). Time: timestamptz (UTC, DB clock).
-- Invariant: ticket_tiers.remaining = capacity - SUM(qty of HELD/CONFIRMED items)
-- ---------------------------------------------------------------------------

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name  text NOT NULL,
  timezone      text NOT NULL DEFAULT 'UTC',
  country_code  char(2),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL UNIQUE,
  name        text NOT NULL,
  venue       text NOT NULL,
  starts_at   timestamptz NOT NULL,
  timezone    text NOT NULL DEFAULT 'UTC',
  currency    char(3) NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Ticket tiers: guarded inventory counters
CREATE TABLE ticket_tiers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id       uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  code           text NOT NULL CHECK (code IN ('VIP', 'FRONT_ROW', 'GA')),
  name           text NOT NULL,
  price_cents    integer NOT NULL CHECK (price_cents > 0),
  capacity       integer NOT NULL CHECK (capacity > 0),
  remaining      integer NOT NULL,
  max_per_order  integer NOT NULL DEFAULT 6 CHECK (max_per_order > 0),
  sort_order     smallint NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, code),
  CHECK (remaining >= 0),
  CHECK (remaining <= capacity)
);

-- Orders: one booking attempt
CREATE TABLE orders (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id),
  event_id    uuid NOT NULL REFERENCES events(id),
  status      text NOT NULL DEFAULT 'PENDING_PAYMENT'
              CHECK (status IN ('PENDING_PAYMENT', 'PAID', 'PAYMENT_FAILED', 'EXPIRED', 'CANCELLED')),
  total_cents integer NOT NULL CHECK (total_cents >= 0),
  currency    char(3) NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  expires_at  timestamptz NOT NULL DEFAULT (now() + interval '10 minutes'),
  paid_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'PAID' OR paid_at IS NOT NULL)
);

CREATE INDEX orders_user_created_idx ON orders (user_id, created_at DESC);
CREATE INDEX orders_pending_expiry_idx ON orders (expires_at) WHERE status = 'PENDING_PAYMENT';

-- Order items = line items AND holds (HELD -> CONFIRMED / RELEASED / EXPIRED)
CREATE TABLE order_items (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id          uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  tier_id           uuid NOT NULL REFERENCES ticket_tiers(id),
  qty               integer NOT NULL CHECK (qty > 0),
  unit_price_cents  integer NOT NULL CHECK (unit_price_cents >= 0),
  line_total_cents  integer GENERATED ALWAYS AS (qty * unit_price_cents) STORED,
  status            text NOT NULL DEFAULT 'HELD'
                    CHECK (status IN ('HELD', 'CONFIRMED', 'RELEASED', 'EXPIRED')),
  expires_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, tier_id),
  CHECK (status <> 'HELD' OR expires_at IS NOT NULL)
);

CREATE INDEX order_items_order_idx ON order_items (order_id);
CREATE INDEX order_items_hold_expiry_idx ON order_items (expires_at) WHERE status = 'HELD';
CREATE INDEX order_items_tier_status_idx ON order_items (tier_id, status);

-- Idempotency: one row per (user, key); response snapshot for replay
CREATE TABLE idempotency_keys (
  user_id          uuid NOT NULL REFERENCES users(id),
  key              text NOT NULL CHECK (length(key) BETWEEN 1 AND 128),
  request_hash     text NOT NULL,
  status           text NOT NULL DEFAULT 'IN_PROGRESS'
                   CHECK (status IN ('IN_PROGRESS', 'COMPLETED')),
  order_id         uuid REFERENCES orders(id) ON DELETE SET NULL,
  response_status  integer,
  response_body    jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  PRIMARY KEY (user_id, key),
  CHECK (status <> 'COMPLETED' OR (response_status IS NOT NULL AND response_body IS NOT NULL))
);

CREATE INDEX idempotency_keys_expiry_idx ON idempotency_keys (expires_at);

-- Simulated payments: exactly one record per order
CREATE TABLE payments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id        uuid NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  amount_cents    integer NOT NULL CHECK (amount_cents > 0),
  currency        char(3) NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  status          text NOT NULL DEFAULT 'PENDING'
                  CHECK (status IN ('PENDING', 'SUCCEEDED', 'FAILED', 'VOIDED', 'REFUNDED')),
  provider        text NOT NULL DEFAULT 'simulated',
  provider_ref    text UNIQUE,
  failure_reason  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX payments_status_idx ON payments (status);

-- Outbox for reliable async events / reconciliation
CREATE TABLE outbox_events (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  aggregate_type  text NOT NULL CHECK (aggregate_type IN ('order', 'payment', 'inventory')),
  aggregate_id    uuid NOT NULL,
  event_type      text NOT NULL,
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  available_at    timestamptz NOT NULL DEFAULT now(),
  processed_at    timestamptz,
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error      text
);

CREATE INDEX outbox_pending_idx ON outbox_events (available_at, id) WHERE processed_at IS NULL;

-- Shared updated_at trigger
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER ticket_tiers_set_updated_at     BEFORE UPDATE ON ticket_tiers     FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER orders_set_updated_at           BEFORE UPDATE ON orders           FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER order_items_set_updated_at      BEFORE UPDATE ON order_items      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER idempotency_keys_set_updated_at BEFORE UPDATE ON idempotency_keys FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER payments_set_updated_at         BEFORE UPDATE ON payments         FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Views
CREATE VIEW ticket_availability AS
SELECT
  t.id            AS tier_id,
  t.event_id,
  t.code,
  t.name,
  t.price_cents,
  t.capacity,
  t.remaining     AS available,
  (t.capacity - t.remaining) AS held_and_sold,
  t.max_per_order
FROM ticket_tiers t;

-- Empty result set means the counter matches the ledger (HELD + CONFIRMED).
CREATE VIEW tier_invariant_violations AS
SELECT
  t.id          AS tier_id,
  t.event_id,
  t.code,
  t.capacity,
  t.remaining,
  COALESCE(SUM(oi.qty) FILTER (WHERE oi.status IN ('HELD', 'CONFIRMED')), 0)::integer AS ledger_qty
FROM ticket_tiers t
LEFT JOIN order_items oi ON oi.tier_id = t.id
GROUP BY t.id
HAVING t.capacity - t.remaining
       <> COALESCE(SUM(oi.qty) FILTER (WHERE oi.status IN ('HELD', 'CONFIRMED')), 0);
