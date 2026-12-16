-- 007_backend_hardening.sql
-- Index the reaper's idempotency-key lookup by order_id, and add a payment
-- processing lease so a crashed/in-flight payment claim can be reclaimed after
-- the lease expires instead of blocking retries until hold expiry.

CREATE INDEX IF NOT EXISTS idempotency_keys_order_idx
  ON idempotency_keys (order_id)
  WHERE order_id IS NOT NULL;

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS processing_lease_until timestamptz;

CREATE INDEX IF NOT EXISTS payments_processing_lease_idx
  ON payments (processing_lease_until)
  WHERE status = 'PROCESSING';
