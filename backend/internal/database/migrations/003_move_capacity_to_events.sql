-- 003_move_capacity_to_events.sql
-- Move the inventory counter from ticket_tiers to events: an event has one
-- total capacity/remaining pool; ticket tiers keep identity, price and limits.

DROP VIEW IF EXISTS tier_invariant_violations;
DROP VIEW IF EXISTS ticket_availability;

ALTER TABLE events
  ADD COLUMN IF NOT EXISTS capacity integer,
  ADD COLUMN IF NOT EXISTS remaining integer,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Backfill from the (previously global) per-tier totals.
UPDATE events
SET capacity = GREATEST(COALESCE((SELECT SUM(t.capacity) FROM ticket_tiers t), 0), 1),
    remaining = LEAST(
      COALESCE((SELECT SUM(t.remaining) FROM ticket_tiers t), 0),
      GREATEST(COALESCE((SELECT SUM(t.capacity) FROM ticket_tiers t), 0), 1)
    );

ALTER TABLE events
  ALTER COLUMN capacity SET NOT NULL,
  ALTER COLUMN remaining SET NOT NULL;

ALTER TABLE events DROP CONSTRAINT IF EXISTS events_capacity_check;
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_remaining_check;
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_remaining_le_capacity_check;
ALTER TABLE events ADD CONSTRAINT events_capacity_check CHECK (capacity > 0);
ALTER TABLE events ADD CONSTRAINT events_remaining_check CHECK (remaining >= 0);
ALTER TABLE events ADD CONSTRAINT events_remaining_le_capacity_check CHECK (remaining <= capacity);

ALTER TABLE ticket_tiers DROP COLUMN IF EXISTS capacity;
ALTER TABLE ticket_tiers DROP COLUMN IF EXISTS remaining;

DROP TRIGGER IF EXISTS events_set_updated_at ON events;
CREATE TRIGGER events_set_updated_at
  BEFORE UPDATE ON events
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Availability is now per event.
CREATE VIEW event_availability AS
SELECT
  e.id        AS event_id,
  e.capacity,
  e.remaining AS available,
  (e.capacity - e.remaining) AS held_and_sold
FROM events e;

-- Empty result set means events.remaining matches the ledger of HELD +
-- CONFIRMED order items across that event's orders.
CREATE VIEW event_invariant_violations AS
SELECT
  e.id          AS event_id,
  e.capacity,
  e.remaining,
  COALESCE(SUM(oi.qty) FILTER (WHERE oi.status IN ('HELD', 'CONFIRMED')), 0)::integer AS ledger_qty
FROM events e
LEFT JOIN orders o ON o.event_id = e.id
LEFT JOIN order_items oi ON oi.order_id = o.id
GROUP BY e.id
HAVING e.capacity - e.remaining
       <> COALESCE(SUM(oi.qty) FILTER (WHERE oi.status IN ('HELD', 'CONFIRMED')), 0);
