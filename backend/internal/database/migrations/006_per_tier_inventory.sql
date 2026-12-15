-- 006_per_tier_inventory.sql
-- Restore per-tier inventory: each tier has its own quota (VIP 50, Front Row
-- 100, GA 500) and each event×tier gets 4 buckets. Events no longer carry a
-- capacity counter; event totals are derived by summing tiers/buckets.

DROP VIEW IF EXISTS event_invariant_violations;
DROP VIEW IF EXISTS event_availability;

-- Tier quotas (seed values matching the original price tiers).
ALTER TABLE ticket_tiers ADD COLUMN capacity integer;
UPDATE ticket_tiers
SET capacity = CASE code
  WHEN 'VIP' THEN 50
  WHEN 'FRONT_ROW' THEN 100
  WHEN 'GA' THEN 500
  ELSE 1
END;
ALTER TABLE ticket_tiers ALTER COLUMN capacity SET NOT NULL;
ALTER TABLE ticket_tiers DROP CONSTRAINT IF EXISTS ticket_tiers_capacity_check;
ALTER TABLE ticket_tiers ADD CONSTRAINT ticket_tiers_capacity_check CHECK (capacity > 0);

-- Rebuild buckets per (event, tier) and the allocation ledger.
DROP TABLE IF EXISTS booking_allocations;
DROP TABLE IF EXISTS inventory_buckets;

CREATE TABLE inventory_buckets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id    uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  tier_id     uuid NOT NULL REFERENCES ticket_tiers(id) ON DELETE CASCADE,
  bucket_no   integer NOT NULL CHECK (bucket_no >= 0),
  capacity    integer NOT NULL CHECK (capacity > 0),
  remaining   integer NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, tier_id, bucket_no),
  CHECK (remaining >= 0),
  CHECK (remaining <= capacity)
);

CREATE INDEX inventory_buckets_event_tier_idx ON inventory_buckets (event_id, tier_id);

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

-- Creates up to 4 buckets for one (event, tier) from the tier quota.
CREATE OR REPLACE FUNCTION create_buckets_for_event_tier(ev uuid, tr uuid, cap_total integer)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  base int := cap_total / 4;
  rem int := cap_total % 4;
  c int;
BEGIN
  FOR i IN 0..3 LOOP
    c := base + CASE WHEN i < rem THEN 1 ELSE 0 END;
    IF c > 0 THEN
      INSERT INTO inventory_buckets (event_id, tier_id, bucket_no, capacity, remaining)
      VALUES (ev, tr, i, c, c)
      ON CONFLICT (event_id, tier_id, bucket_no) DO NOTHING;
    END IF;
  END LOOP;
END;
$$;

-- Backfill buckets for existing events × tiers.
DO $$
DECLARE
  ev RECORD;
  tr RECORD;
BEGIN
  FOR ev IN SELECT id FROM events LOOP
    FOR tr IN SELECT id, capacity FROM ticket_tiers LOOP
      PERFORM create_buckets_for_event_tier(ev.id, tr.id, tr.capacity);
    END LOOP;
  END LOOP;
END $$;

-- Backfill allocations for any existing active (HELD/CONFIRMED) items.
DO $$
DECLARE
  it RECORD;
  b RECORD;
  need int;
  take int;
BEGIN
  FOR it IN
    SELECT oi.id AS item_id, oi.qty, oi.tier_id, o.event_id
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    WHERE oi.status IN ('HELD', 'CONFIRMED')
    ORDER BY oi.created_at, oi.id
  LOOP
    need := it.qty;
    FOR b IN
      SELECT id, remaining
      FROM inventory_buckets
      WHERE event_id = it.event_id AND tier_id = it.tier_id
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
      RAISE EXCEPTION 'per-tier bucketing backfill failed: insufficient % capacity for order_item %', it.tier_id, it.id;
    END IF;
  END LOOP;
END $$;

-- Event capacity is now derived from tiers; replace old event-level triggers/column.
DROP TRIGGER IF EXISTS events_create_buckets ON events;
DROP FUNCTION IF EXISTS create_event_buckets();
DROP TRIGGER IF EXISTS ticket_tiers_create_buckets ON ticket_tiers;

ALTER TABLE events DROP COLUMN IF EXISTS capacity;

CREATE OR REPLACE FUNCTION create_event_tier_buckets_on_event()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  tr RECORD;
BEGIN
  FOR tr IN SELECT id, capacity FROM ticket_tiers LOOP
    PERFORM create_buckets_for_event_tier(NEW.id, tr.id, tr.capacity);
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER events_create_buckets
  AFTER INSERT ON events
  FOR EACH ROW EXECUTE FUNCTION create_event_tier_buckets_on_event();

CREATE OR REPLACE FUNCTION create_event_tier_buckets_on_tier()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  ev RECORD;
BEGIN
  FOR ev IN SELECT id FROM events LOOP
    PERFORM create_buckets_for_event_tier(ev.id, NEW.id, NEW.capacity);
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ticket_tiers_create_buckets
  AFTER INSERT ON ticket_tiers
  FOR EACH ROW EXECUTE FUNCTION create_event_tier_buckets_on_tier();

-- Views: per (event, tier) with event totals derived by summing tiers.
CREATE VIEW event_availability AS
SELECT
  e.id                                            AS event_id,
  t.id                                            AS tier_id,
  t.code,
  t.name,
  t.price_cents,
  t.capacity,
  COALESCE(b.remaining, 0)::integer               AS available,
  (t.capacity - COALESCE(b.remaining, 0))::integer AS held_and_sold,
  COALESCE(b.bucket_count, 0)::integer            AS buckets
FROM events e
CROSS JOIN ticket_tiers t
LEFT JOIN (
  SELECT event_id, tier_id, SUM(remaining) AS remaining, COUNT(*) AS bucket_count
  FROM inventory_buckets
  GROUP BY event_id, tier_id
) b ON b.event_id = e.id AND b.tier_id = t.id;

-- Empty result set = all invariants hold for every (event, tier):
--   sum(bucket.capacity)  = tier.capacity
--   sum(bucket.remaining) = tier.capacity - ledger(HELD+CONFIRMED qty for tier)
--   sum(bucket.remaining) = sum(bucket.capacity) - allocations of active items
--   ledger(active qty)    = allocations of active items
CREATE VIEW event_invariant_violations AS
WITH expected AS (
  SELECT e.id AS event_id, t.id AS tier_id, t.capacity AS tier_capacity
  FROM events e
  CROSS JOIN ticket_tiers t
),
bucket_totals AS (
  SELECT event_id, tier_id,
         COALESCE(SUM(capacity), 0)::integer  AS bucket_capacity,
         COALESCE(SUM(remaining), 0)::integer AS bucket_remaining
  FROM inventory_buckets
  GROUP BY event_id, tier_id
),
ledger AS (
  SELECT o.event_id, oi.tier_id, COALESCE(SUM(oi.qty), 0)::integer AS ledger_qty
  FROM orders o
  JOIN order_items oi ON oi.order_id = o.id
  WHERE oi.status IN ('HELD', 'CONFIRMED')
  GROUP BY o.event_id, oi.tier_id
),
allocated AS (
  SELECT ib.event_id, ib.tier_id, COALESCE(SUM(ba.qty), 0)::integer AS allocated_qty
  FROM booking_allocations ba
  JOIN order_items oi ON oi.id = ba.order_item_id
  JOIN inventory_buckets ib ON ib.id = ba.bucket_id
  WHERE oi.status IN ('HELD', 'CONFIRMED')
  GROUP BY ib.event_id, ib.tier_id
)
SELECT
  ex.event_id,
  ex.tier_id,
  ex.tier_capacity,
  COALESCE(bt.bucket_capacity, 0)  AS bucket_capacity,
  COALESCE(bt.bucket_remaining, 0) AS bucket_remaining,
  COALESCE(l.ledger_qty, 0)        AS ledger_qty,
  COALESCE(a.allocated_qty, 0)     AS allocated_qty
FROM expected ex
LEFT JOIN bucket_totals bt ON bt.event_id = ex.event_id AND bt.tier_id = ex.tier_id
LEFT JOIN ledger l ON l.event_id = ex.event_id AND l.tier_id = ex.tier_id
LEFT JOIN allocated a ON a.event_id = ex.event_id AND a.tier_id = ex.tier_id
WHERE COALESCE(bt.bucket_capacity, 0) <> ex.tier_capacity
   OR COALESCE(bt.bucket_remaining, 0) <> ex.tier_capacity - COALESCE(l.ledger_qty, 0)
   OR COALESCE(bt.bucket_remaining, 0) <> COALESCE(bt.bucket_capacity, 0) - COALESCE(a.allocated_qty, 0)
   OR COALESCE(l.ledger_qty, 0) <> COALESCE(a.allocated_qty, 0);
