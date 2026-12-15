-- 002_drop_tier_event_id.sql
-- Ticket tiers are global to the (single-event) app and no longer carry an
-- event_id. Recreate the dependent views without the column.

DROP VIEW IF EXISTS tier_invariant_violations;
DROP VIEW IF EXISTS ticket_availability;

ALTER TABLE ticket_tiers DROP CONSTRAINT IF EXISTS ticket_tiers_event_id_fkey;
ALTER TABLE ticket_tiers DROP CONSTRAINT IF EXISTS ticket_tiers_event_id_code_key;
ALTER TABLE ticket_tiers DROP COLUMN IF EXISTS event_id;

-- Tier codes are now globally unique (one set of VIP / FRONT_ROW / GA tiers).
ALTER TABLE ticket_tiers DROP CONSTRAINT IF EXISTS ticket_tiers_code_key;
ALTER TABLE ticket_tiers ADD CONSTRAINT ticket_tiers_code_key UNIQUE (code);

CREATE VIEW ticket_availability AS
SELECT
  t.id            AS tier_id,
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
  t.code,
  t.capacity,
  t.remaining,
  COALESCE(SUM(oi.qty) FILTER (WHERE oi.status IN ('HELD', 'CONFIRMED')), 0)::integer AS ledger_qty
FROM ticket_tiers t
LEFT JOIN order_items oi ON oi.tier_id = t.id
GROUP BY t.id
HAVING t.capacity - t.remaining
       <> COALESCE(SUM(oi.qty) FILTER (WHERE oi.status IN ('HELD', 'CONFIRMED')), 0);
