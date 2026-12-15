-- 005_bucketing.sql
-- Spread event inventory across 4 sub-buckets per event so concurrent
-- reservations serialize on different rows rather than a single hot row.
--
-- inventory_buckets: source of truth for remaining inventory (events.remaining
-- is dropped; events.capacity remains the immutable total).
-- booking_allocations: maps each order_item's qty to the bucket(s) it consumed,
-- so release/expiry restores exactly the right buckets exactly once.

DROP VIEW IF EXISTS event_invariant_violations;
DROP VIEW IF EXISTS event_availability;

CREATE TABLE inventory_buckets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id    uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  bucket_no   integer NOT NULL CHECK (bucket_no >= 0),
  capacity    integer NOT NULL CHECK (capacity > 0),
  remaining   integer NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, bucket_no),
  CHECK (remaining >= 0),
  CHECK (remaining <= capacity)
);

CREATE INDEX inventory_buckets_event_idx ON inventory_buckets (event_id);

CREATE TRIGGER inventory_buckets_set_updated_at
  BEFORE UPDATE ON inventory_buckets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE booking_allocations (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_item_id  uuid NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  bucket_id      uuid NOT NULL REFERENCES inventory_buckets(id),
  qty            integer NOT NULL CHECK (qty > 0),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_item_id, bucket_id)
);

CREATE INDEX booking_allocations_order_item_idx ON booking_allocations (order_item_id);
CREATE INDEX booking_allocations_bucket_idx ON booking_allocations (bucket_id);

-- ---------------------------------------------------------------------------
-- Backfill buckets for existing events (4 buckets, capacity split evenly).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  ev RECORD;
  base int;
  rem int;
  cap int;
BEGIN
  FOR ev IN SELECT id, capacity FROM events LOOP
    base := ev.capacity / 4;
    rem := ev.capacity % 4;
    FOR i IN 0..3 LOOP
      cap := base + CASE WHEN i < rem THEN 1 ELSE 0 END;
      IF cap > 0 THEN
        INSERT INTO inventory_buckets (event_id, bucket_no, capacity, remaining)
        VALUES (ev.id, i, cap, cap);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Backfill allocations for existing active (HELD/CONFIRMED) items and reduce
-- bucket remaining accordingly. Splits an item across buckets if needed.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  it RECORD;
  b RECORD;
  need int;
  take int;
BEGIN
  FOR it IN
    SELECT oi.id AS item_id, oi.qty, o.event_id
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    WHERE oi.status IN ('HELD', 'CONFIRMED')
    ORDER BY oi.created_at, oi.id
  LOOP
    need := it.qty;
    FOR b IN
      SELECT id, remaining
      FROM inventory_buckets
      WHERE event_id = it.event_id
      ORDER BY bucket_no
    LOOP
      EXIT WHEN need <= 0;
      IF b.remaining <= 0 THEN
        CONTINUE;
      END IF;
      take := LEAST(need, b.remaining);
      UPDATE inventory_buckets
      SET remaining = remaining - take, updated_at = now()
      WHERE id = b.id;
      INSERT INTO booking_allocations (order_item_id, bucket_id, qty)
      VALUES (it.item_id, b.id, take);
      need := need - take;
    END LOOP;
    IF need > 0 THEN
      RAISE EXCEPTION 'bucketing backfill failed: insufficient bucket capacity for order_item %', it.id;
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- events.remaining is replaced by SUM(inventory_buckets.remaining).
-- ---------------------------------------------------------------------------
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_remaining_check;
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_remaining_le_capacity_check;
ALTER TABLE events DROP COLUMN IF EXISTS remaining;

-- ---------------------------------------------------------------------------
-- Future events automatically get 4 buckets split from their capacity.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION create_event_buckets()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  base int := NEW.capacity / 4;
  rem int := NEW.capacity % 4;
  cap int;
BEGIN
  FOR i IN 0..3 LOOP
    cap := base + CASE WHEN i < rem THEN 1 ELSE 0 END;
    IF cap > 0 THEN
      INSERT INTO inventory_buckets (event_id, bucket_no, capacity, remaining)
      VALUES (NEW.id, i, cap, cap);
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS events_create_buckets ON events;
CREATE TRIGGER events_create_buckets
  AFTER INSERT ON events
  FOR EACH ROW EXECUTE FUNCTION create_event_buckets();

-- ---------------------------------------------------------------------------
-- Views
-- ---------------------------------------------------------------------------
CREATE VIEW event_availability AS
SELECT
  e.id                                            AS event_id,
  e.capacity,
  COALESCE(b.remaining, 0)::integer               AS available,
  (e.capacity - COALESCE(b.remaining, 0))::integer AS held_and_sold,
  COALESCE(b.bucket_count, 0)::integer            AS buckets
FROM events e
LEFT JOIN (
  SELECT event_id, SUM(remaining) AS remaining, COUNT(*) AS bucket_count
  FROM inventory_buckets
  GROUP BY event_id
) b ON b.event_id = e.id;

-- Empty result set = bucketing invariants hold:
--   sum(bucket.capacity)  = event.capacity
--   sum(bucket.remaining) = event.capacity - ledger(HELD+CONFIRMED qty)
--   sum(bucket.remaining) = sum(bucket.capacity) - sum(allocations of active items)
--   ledger(HELD+CONFIRMED qty) = sum(allocations of active items)
CREATE VIEW event_invariant_violations AS
WITH bucket_totals AS (
  SELECT event_id,
         COALESCE(SUM(capacity), 0)::integer  AS bucket_capacity,
         COALESCE(SUM(remaining), 0)::integer AS bucket_remaining
  FROM inventory_buckets
  GROUP BY event_id
),
ledger AS (
  SELECT o.event_id, COALESCE(SUM(oi.qty), 0)::integer AS ledger_qty
  FROM orders o
  JOIN order_items oi ON oi.order_id = o.id
  WHERE oi.status IN ('HELD', 'CONFIRMED')
  GROUP BY o.event_id
),
allocated AS (
  SELECT ib.event_id, COALESCE(SUM(ba.qty), 0)::integer AS allocated_qty
  FROM booking_allocations ba
  JOIN order_items oi ON oi.id = ba.order_item_id
  JOIN inventory_buckets ib ON ib.id = ba.bucket_id
  WHERE oi.status IN ('HELD', 'CONFIRMED')
  GROUP BY ib.event_id
)
SELECT
  e.id                                  AS event_id,
  e.capacity,
  COALESCE(bt.bucket_capacity, 0)       AS bucket_capacity,
  COALESCE(bt.bucket_remaining, 0)      AS bucket_remaining,
  COALESCE(l.ledger_qty, 0)             AS ledger_qty,
  COALESCE(a.allocated_qty, 0)          AS allocated_qty
FROM events e
LEFT JOIN bucket_totals bt ON bt.event_id = e.id
LEFT JOIN ledger l ON l.event_id = e.id
LEFT JOIN allocated a ON a.event_id = e.id
WHERE COALESCE(bt.bucket_capacity, 0) <> e.capacity
   OR COALESCE(bt.bucket_remaining, 0) <> e.capacity - COALESCE(l.ledger_qty, 0)
   OR COALESCE(bt.bucket_remaining, 0) <> COALESCE(bt.bucket_capacity, 0) - COALESCE(a.allocated_qty, 0)
   OR COALESCE(l.ledger_qty, 0) <> COALESCE(a.allocated_qty, 0);
